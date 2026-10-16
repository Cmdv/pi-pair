;;; pi-pair.el --- Pair and Spec controls and the pairing adapter for pi -*- lexical-binding: t; -*-

;; Author: Vincent Orr <vincent@cmdv.me>
;; URL: https://github.com/Cmdv/pi-pair/tree/main/editors/emacs
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1") (pi "0.2.0"))
;; Keywords: tools, ai
;; SPDX-License-Identifier: GPL-3.0-or-later

;;; Commentary:
;; The pi-pair adapter: the handshake and the requests the core sends to the
;; editor (show, annotate, present, clear, open, buffer_state, ask), and the
;; Pair/Spec composer: its heading, contextual shortcuts and controls, and
;; the check for unsaved spec buffers.
;; Install the Pi backend separately.  Call `pi-pair-setup' before starting
;; chats; loading this library alone neither opts in nor restarts a process.

;;; Code:
(require 'json)
(require 'seq)
(require 'subr-x)
(require 'project)
(require 'pi)
(unless (and (boundp 'pi-version) (not (version< pi-version "0.2.0")))
  (error "pi-pair requires pi 0.2.0 or newer; update the frontend and restart Emacs"))
(unless (fboundp 'pi--separate-dialog-window)
  (error "pi-pair busy controls require updated native Pi; update the frontend and restart Emacs"))
(require 'pi-pair-show)

;; ── Options ─────────────────────────────────────────────────────────────

(defcustom pi-show-code-when-off nil
  "When non-nil, Pi can show and annotate code in buffers with pairing off.
With pairing on it always can.  Needs the pi-pair core; applies from
the next Pi start."
  :type 'boolean
  :group 'pi)

;; ── Adapter requests ────────────────────────────────────────────────────

(defun pi--ask-questions (args)
  "Return the v1 ask ARGS' questions as (LABEL QUESTION OPTIONS CLOSED)."
  (pi--adapter-fields args (if (assq 'title args) '(questions title) '(questions)))
  (let ((questions (alist-get 'questions args))
        (text-p (lambda (text) (and (stringp text) (not (string-empty-p text))))))
    (when (and (assq 'title args) (not (funcall text-p (alist-get 'title args))))
      (user-error "Invalid ask title"))
    (unless (and (vectorp questions) (<= 1 (length questions) 5))
      (user-error "Ask needs one to five questions"))
    (seq-map (lambda (question)
               (pi--adapter-fields question (if (assq 'closed question)
                                               '(label question options closed)
                                             '(label question options)))
               (let-alist question
                 (unless (and (funcall text-p .label) (<= (length .label) 16)
                              (funcall text-p .question)
                              (vectorp .options) (<= (length .options) 5)
                              (seq-every-p text-p .options)
                              (or (not (assq 'closed question))
                                  (memq .closed '(t :json-false))))
                   (user-error "Invalid question"))
                 (list .label .question (append .options nil) (eq .closed t))))
             questions)))

(defun pi--adapter-respond (session request value)
  "Reply to adapter REQUEST for SESSION with JSON VALUE."
  (pi--respond session (alist-get 'id request) `((value . ,(json-encode value)))))

(defun pi--adapter-open (session args)
  "Open ARGS' project file at line one for SESSION without taking focus.
Refresh a disk-changed visiting buffer only when it has no unsaved edits."
  (pi--adapter-fields args '(path))
  (let ((path (alist-get 'path args)))
    (unless (pi--safe-relative-path-p path)
      (user-error "Path is not a safe project-relative path"))
    (let* ((file (concat (file-name-as-directory (pi-session-directory session)) path))
           ;; Validate resolved containment before visiting or reverting anything.
           (location (pi--code-location session file 1 1))
           (buffer (car location)))
      (with-current-buffer buffer
        (when (and (not (buffer-modified-p))
                   (not (verify-visited-file-modtime buffer)))
          (let ((enable-local-variables :safe)
                (enable-local-eval nil))
            (revert-buffer t t))))
      (pi--open-code session buffer (cadr (pi--code-location session file 1 1))))))

(defun pi--buffer-state (session args)
  "Return whether each of ARGS' project paths is open and modified for SESSION.
The result is a vector in request order.  Never visit a file."
  (pi--adapter-fields args '(paths))
  (let ((paths (alist-get 'paths args))
        (directory (file-name-as-directory (pi-session-directory session))))
    (unless (and (vectorp paths) (> (length paths) 0)
                 (seq-every-p (lambda (path)
                                (and (stringp path) (not (string-empty-p path))
                                     (or (pi--safe-relative-path-p path)
                                         ;; An absolute path is a developer-approved external target,
                                         ;; which has no project-relative form; only its buffer is read.
                                         (file-name-absolute-p path))))
                              paths)
                 (= (length (seq-uniq paths)) (length paths)))
      (user-error "buffer_state requires unique paths"))
    (seq-into
     (seq-map (lambda (path)
                ;; Prefix the directory so a literal ~ path is not expanded; absolute paths stand alone.
                (let* ((file (if (file-name-absolute-p path) (expand-file-name path) (concat directory path)))
                       (buffer (find-buffer-visiting file)))
                  (unless (or (file-name-absolute-p path)
                              (file-in-directory-p (file-truename file) directory))
                    (user-error "File is outside this session's project"))
                  `((path . ,path)
                    (open . ,(if buffer t :json-false))
                    (modified . ,(if (and buffer (buffer-modified-p buffer)) t :json-false)))))
              paths)
     'vector)))

(defun pi--adapter-request (session request)
  "Handle a pi v1 adapter REQUEST, replying once on its original connection."
  (let* ((process (pi-session-process session))
         answered
         (reply (lambda (value)
                  (unless answered
                    (setq answered t)
                    (when (eq process (pi-session-process session))
                      (pi--adapter-respond session request value))))))
    (condition-case err
      (let ((args (json-parse-string (alist-get 'placeholder request)
                                    :object-type 'alist :array-type 'array
                                    :null-object :json-null :false-object :json-false)))
        (pcase (string-remove-prefix "pi-pair:v1:" (alist-get 'title request))
          ("handshake"
           (pi--adapter-fields args '(version coreVersion))
           (unless (and (numberp (alist-get 'version args)) (= (alist-get 'version args) 1)
                        (stringp (alist-get 'coreVersion args))
                        (not (string-empty-p (alist-get 'coreVersion args))))
             (user-error "Invalid handshake"))
           (funcall reply
                                     `((version . 1) (editor . "emacs")
                                       (capabilities . ["show" "present" "annotate" "clear" "buffer_state" "ask" "open"])
                                       (showWhenOff . ,(if pi-show-code-when-off t :json-false)))))
          ("buffer_state"
           (funcall reply
                                     `((ok . t) (buffers . ,(pi--buffer-state session args)))))
          ("open"
           (pi--adapter-open session args)
           (funcall reply '((ok . t))))
          ("show"
           (pi--show session args)
           (funcall reply '((ok . t))))
          ("annotate"
           (pi--annotate session args)
           (funcall reply '((ok . t))))
          ("present"
           (pi--present session args)
           (funcall reply '((ok . t))))
          ("clear"
           (pi--clear-annotations session args)
           (funcall reply '((ok . t))))
          ("ask"
           (let ((questions (pi--ask-questions args)))
             (pi-pair--open-control
              session request
              :questions questions
              :title (alist-get 'title args)
              :callback (lambda (answers)
                          (funcall reply
                           `((ok . t)
                             (answers . ,(vconcat
                                          (mapcar (pcase-lambda (`(,text . ,typed))
                                                    (and text `((answer . ,text)
                                                                (typed . ,(or typed :json-false)))))
                                                  (or answers (make-list (length questions) nil)))))))))))
          (_ (user-error "Unknown pi adapter method"))))
    (error (funcall reply `((ok . :json-false) (error . ,(error-message-string err))))))))

;; ── Pair and Spec controls ──────────────────────────────────────────────

(defun pi--pair-active-p (session)
  "Return non-nil when SESSION has the core's active Pair status."
  (gethash "pair" (pi-session-statuses session)))

(defun pi-pair--pairing-p (session)
  "Return non-nil while SESSION is pairing or learning, not writing a spec."
  (string-prefix-p "Pairing:" (or (pi--pair-active-p session) "")))

(defun pi--pair-labels (options)
  "Decorate OPTIONS with task status and discoverable control shortcuts."
  (mapcar (lambda (option)
            (let* ((label (if (and (stringp option)
                                   (or (string-search " · agreed" option) (string-search " · done" option)))
                              (propertize option 'face 'pi-pair-agreed)
                            option))
                   (command (pcase option
                              ("Home" #'pi-pair-menu)
                              ((or "Tasks" "Task list") #'pi-chat-list)
                              ("Profile" #'pi-pair-profile)
                              ("Exit Pair" #'pi-pair-exit)))
                   (key (and command (where-is-internal command nil t))))
              (if key (concat label (propertize (concat "  " (key-description key)) 'face 'pi-footer-dim)) label)))
          options))

(defun pi--pair-heading (session)
  "Return SESSION's Pair status, or just Pair for its setup menus/questions.
Breadcrumbs stay in the controls, not in the status strip.
This is presentation only; controls still require the core's active status."
  (if-let ((status (pi--pair-active-p session)))
      (string-trim (pi-render-strip-ansi status))
    (let* ((buffer (pi-session-transcript session))
           (title (or (plist-get (pi-session-answer session) :title)
                      (when (buffer-live-p buffer)
                        (with-current-buffer buffer
                          (when (and pi-dialog--request (not pi-dialog--resolved))
                            (or pi-dialog--heading pi-dialog--title))))))
           (heading (and title (car (split-string title "\n")))))
      (when (and heading (or (equal heading "Pair")
                             (string-prefix-p "Pair › " heading)
                             (string-prefix-p "Pair · " heading)))
        heading))))

(defun pi--pair-context (heading)
  "Compact backend HEADING, leaving secondary profile settings in help text."
  (let* ((parts (split-string heading " · " t))
         (learning (member "Learning: on" parts))
         (first (car parts))
         (activity (cond ((string-prefix-p "Pairing" first) (if learning "Learn" "Pair"))
                         ((string-prefix-p "Spec:" first) "Specs"))))
    (when activity
      (setq parts (cons activity
                        (cons (string-trim (replace-regexp-in-string "\\`[^:]+:?" "" first))
                              (cdr parts)))))
    (string-join
     (delq nil
           (mapcar (lambda (part)
                     (cond ((string-empty-p part) nil)
                           ((string-match-p "\\`\\(Pause:\\|Assistance:\\|Learning:\\)" part) nil)
                           ((string-prefix-p "Driver: " part)
                            (concat (if (member part '("Driver: you" "Driver: human" "Driver: user"))
                                        "user" "model") " drives"))
                           ((equal part "Changes awaiting review") "Review pending")
                           ((string-prefix-p "Task: " part) (concat "Task " (substring part 6)))
                           (t part))) parts)) " · ")))

(defun pi--pair-fit (heading width)
  "Fit compact HEADING into WIDTH, prioritizing review, driver and task."
  (if (<= (string-width heading) width) heading
    (let* ((parts (split-string heading " · " t))
           (critical (append (when (member "Review pending" parts) (list "Review pending"))
                             (seq-filter (lambda (part) (member part '("user drives" "model drives"))) parts)
                             (seq-filter (lambda (part) (string-match-p "\\`Tasks?[: ]" part)) parts)))
           (rest (seq-remove (lambda (part) (member part critical)) parts)))
      (truncate-string-to-width (string-join (append critical rest) " · ") width nil nil "…"))))

(defun pi-pair--options-buffer (session)
  "Return SESSION's active Options dialog, inline or separate."
  (seq-find (lambda (buffer) (with-current-buffer buffer (equal pi-dialog--title "Options")))
            (pi-dialog-buffers session)))

(defun pi--pair-panel (session heading width)
  "Render SESSION's HEADING with only the menu entry shortcut at WIDTH."
  (let* ((context (if (pi--pair-active-p session) (pi--pair-context heading) "Pair"))
         (controls (and (pi-pair--pairing-p session)
                        (not (pi-pair--options-buffer session))
                        "C-c C-o Options"))
         (full (concat " " context (when controls (concat " | " controls))))
         (rows (if (<= (string-width full) width) (list full)
                 (cons (concat " " (pi--pair-fit context (max 0 (1- width))))
                       (when controls (list (concat " " controls))))))
         (help (concat heading (when controls (concat "\n" controls)))))
    (mapconcat (lambda (row)
                 (propertize (truncate-string-to-width row width nil nil "…")
                             'face 'pi-footer-dim 'help-echo help)) rows "\n")))

(defun pi--pair-control (command)
  "Send Pair COMMAND without consuming the chat draft.
The core remains authoritative; widget availability is only a local guard."
  (let ((session (pi--current-session)))
    (unless (buffer-local-value 'pi-pair-mode (pi-session-transcript session))
      (user-error "Enable pi-pair-mode in this chat first"))
    (unless (pi--pair-active-p session) (user-error "Pair is inactive"))
    (unless (seq-some (lambda (line) (string-search command line))
                      (alist-get "pi-pair" (pi-session-widgets session) nil nil #'equal))
      (user-error "Pair control is not currently available"))
    ;; Registered extension commands execute immediately; unknown controls must not become steering input.
    (pi--request session "prompt" `((message . ,command)))))

(defun pi-pair-menu ()
  "Open Pair's Home menu without consuming the chat draft."
  (interactive)
  (let ((session (pi--current-session)))
    (unless (buffer-local-value 'pi-pair-mode (pi-session-transcript session))
      (user-error "Enable pi-pair-mode in this chat first"))
    (unless (pi--pi-command-p session "pair")
      (user-error "This Pi backend does not offer /pair"))
    (pi--request session "prompt" '((message . "/pair")))))

(defun pi-pair-options ()
  "Open Pair/Learn options; otherwise keep native transcript focus."
  (interactive)
  (let ((session (pi--current-session)))
    (if (not (pi-pair--pairing-p session))
        (pi-focus-transcript)
      (if-let ((buffer (pi-pair--options-buffer session)))
          (when-let ((window (get-buffer-window buffer))) (select-window window))
        (pi--request session "prompt" '((message . "/pair --control menu")))))))

(defun pi-pair-approve ()
  "Approve the core's exact pending Pair proposal, keeping the chat draft."
  (interactive)
  (pi--pair-control "/pair --control approve"))

(defun pi-pair-tasks ()
  "Open the core's Pair task list from anywhere in the session."
  (interactive)
  (pi--pair-control "/pair --control tasks"))

(defun pi-pair-profile ()
  "Open the core's Pair profile, keeping the chat draft."
  (interactive)
  (pi--pair-control "/pair --control profile"))

(defun pi-pair-exit ()
  "Exit Pair and cancel its outstanding work, keeping the chat draft."
  (interactive)
  (pi--pair-control "/pair --control exit"))

(defconst pi--spec-directory ".pi/pi-pair/specs/"
  "Where pi keeps specs, relative to the project.")

(defun pi--unsaved-specs (session)
  "Return modified buffers visiting specs in SESSION's project."
  (let ((specs (expand-file-name pi--spec-directory (pi-session-directory session))))
    (seq-filter (lambda (buffer)
                  (let ((file (buffer-file-name buffer)))
                    (and file (buffer-modified-p buffer) (file-in-directory-p file specs))))
                (buffer-list))))

(defun pi--check-unsaved-specs (session)
  "Ask what to do about SESSION's unsaved specs before sending.
Save them, send anyway, or signal a `user-error' so nothing is sent."
  (when-let ((buffers (pi--unsaved-specs session)))
    (pcase (car (read-multiple-choice
                 (format "Unsaved spec %s; Pi reads the saved file"
                         (mapconcat #'buffer-name buffers ", "))
                 '((?s "save and send" "Save the spec, then send")
                   (?a "send anyway" "Send; Pi won't see the unsaved changes")
                   (?c "cancel" "Send nothing and keep the draft"))))
      (?s (dolist (buffer buffers) (with-current-buffer buffer (save-buffer))))
      (?a nil)
      (_ (user-error "Not sent; the draft is kept")))))

;; ── Native integration ──────────────────────────────────────────────────

(defface pi-pair-badge '((t :inherit font-lock-keyword-face :weight bold))
  "Badge for persistent Pair review messages." :group 'pi)
(defface pi-pair '((t :extend t))
  "Pair messages, tinted apart from the developer's own." :group 'pi)
(defface pi-pair-border '((t :inherit font-lock-keyword-face))
  "Pair composer borders; bash borders still take precedence." :group 'pi)
(defface pi-pair-agreed '((t :inherit success))
  "Tasks the developer has already agreed, in Pair's lists." :group 'pi)

(defun pi-pair--refresh-tints ()
  "Refresh the Pair-owned message and source highlight faces."
  (let* ((base (pi-review--rgb (face-background 'default nil t)))
         (tint (or (pi-review--rgb (face-foreground 'font-lock-keyword-face nil t))
                   (pi-review--rgb (face-foreground 'default nil t))))
         (opacity (and (numberp pi-tint-opacity) (max 0.0 (min 1.0 pi-tint-opacity))))
         (highlight (pi-review--rgb (face-background 'highlight nil t))))
    (set-face-attribute 'pi-pair nil :background
                        (if (and base tint opacity (> opacity 0))
                            (pi-review--blend tint base opacity) 'unspecified))
    (set-face-attribute 'pi-code-highlight nil :background
                        (if (and base highlight)
                            (pi-review--blend highlight base 0.25) 'unspecified))))

(add-hook 'pi-render-refresh-tints-hook #'pi-pair--refresh-tints)

(defun pi-render--pair (block)
  "Draw Pair message BLOCK with its badge and complete, tinted body."
  (pi-render--face
   (concat "\n"
           (pi-render--indent
            (concat (propertize (or (pi-block-get block :label) "Pair") 'face 'pi-pair-badge) "\n"
                    (pi-render--assistant block))
            " ")
           "\n")
   'pi-pair))

(defun pi-pair--message (session message text)
  "Render visible Pair MESSAGE and TEXT for SESSION, returning handled."
  (when (equal (alist-get 'customType message) "pi-pair")
    (pi--insert session 'pair :text text :renderer #'pi-render--pair
                :label (alist-get 'badge (alist-get 'details message)))
    t))

(defun pi-pair--control-title-p (title)
  "Return non-nil for a code-owned Pair control TITLE."
  (and (stringp title) (or (member title '("Pair" "Home" "Options"))
                           (string-prefix-p "Pair › " title) (string-prefix-p "Home › " title))))

(defun pi-pair--separate-control-p (session title)
  "Keep controls independent during activity, and response gates while editing."
  (and (pi-pair--control-title-p title)
       (or (string-prefix-p "Pair › Pairing › Respond" title)
           (string-prefix-p "Pair › Learn › Respond" title)
           (pi-session-busy session) (pi-session-answer session) (pi-dialog-buffers session))))

(defun pi-pair--suspend-menu (session)
  "Suspend SESSION's idle inline controls; return a once-only restore/discard function."
  (let ((chat (pi-session-transcript session)))
    (when (and (buffer-live-p chat) (not (pi-session-busy session))
               (not (pi-session-answer session)) (= (length (pi-dialog-buffers session)) 1))
      (with-current-buffer chat
        (when (and pi-dialog--start (eq pi-dialog--owner session)
                   (or (not pi-dialog--questions)
                       (and (string-suffix-p " › Profile" (or pi-dialog--heading ""))
                            (seq-every-p (lambda (question) (nth 3 question)) pi-dialog--questions)))
                   (not pi-dialog--permission) (not pi-dialog--timer) (not pi-dialog--review)
                   (pi-pair--control-title-p (or pi-dialog--heading pi-dialog--title))
                   (not (string-suffix-p " › Allow write" pi-dialog--title)))
          (let* ((request `((id . ,(car pi-dialog--request))))
                 (process (pi-session-process session))
                 (callback pi-dialog--callback)
                 (expanded pi-dialog--expanded)
                 (answers pi-dialog--answers) (tab pi-dialog--tab) (index pi-dialog--index)
                 (arguments (list :title (or pi-dialog--heading pi-dialog--title)
                                  :questions pi-dialog--questions :options pi-dialog--options :values pi-dialog--values
                                  :detail pi-dialog--detail :callback callback :menu pi-dialog--menu
                                  :current pi-dialog--current :selected pi-dialog--index
                                  :search pi-dialog--search :counter pi-dialog--counter))
                 used)
            (setq pi-dialog--callback nil)
            (pi-dialog-cancel)
            (lambda (restore)
              (unless used
                (setq used t)
                (when (and (buffer-live-p chat) (not (pi-session-quitting session))
                           (eq process (pi-session-process session))
                           (or (null process) (process-live-p process)))
                  (with-current-buffer chat
                    (if (and restore (pi--pair-active-p session) (not pi-dialog--request))
                        (progn
                          (apply #'pi--open-dialog session request arguments)
                          (when answers
                            (setq pi-dialog--answers answers)
                            (pi-dialog--set-tab tab))
                          (setq pi-dialog--expanded expanded pi-dialog--index index)
                          (pi-dialog--render))
                      (when callback
                        (let ((pi-dialog--opening t)) (funcall callback nil))))))))))))))

(defun pi-pair--open-control (session request &rest arguments)
  "Open Pair controls without answering SESSION's pending questions or permissions."
  (let* ((title (plist-get arguments :title))
         (resume (when (or (equal title "Options") (and title (string-suffix-p " › Profile" title)))
                   (pi-pair--suspend-menu session)))
         (callback (plist-get arguments :callback))
         (arguments (if resume
                        (plist-put arguments :callback
                                   (lambda (choice)
                                     (let ((back (and (not (bound-and-true-p pi-dialog--opening))
                                                      (or (not (equal title "Options")) (null choice)
                                                          (equal choice "Profile")))))
                                       (unless back (funcall resume nil))
                                       (unwind-protect (when callback (funcall callback choice))
                                         (when back (funcall resume t))))))
                      arguments))
         (separate (pi-pair--separate-control-p session title))
         (arguments (if (and title (string-match-p "\\`Pair\\(?: ›\\|\\'\\)" title))
                        (plist-put arguments :title (concat "Home" (substring title 4)))
                      arguments))
         (buffer (condition-case error
                     (apply #'pi--open-dialog session request :separate separate arguments)
                   (error (when resume (funcall resume t)) (signal (car error) (cdr error))))))
    (when separate
      (with-current-buffer buffer
        (pi-pair-control-mode 1)
        (when (equal title "Options")
          ;; Mode lines cannot wrap the navigation and Exit hints.
          (setq pi-dialog--footer nil)
          (setq-local mode-line-format '(:eval (pi--footer)))
          (pi-dialog--render)
          (pi-dialog--fit))))
    buffer))

(defun pi-pair--ui-request (session request)
  "Claim SESSION's v1 REQUEST and isolate busy Pair menus from model-owned UI."
  (let ((title (alist-get 'title request))
        (method (alist-get 'method request))
        (id (alist-get 'id request)))
    (cond
     ((and (equal method "input") (stringp title) (string-prefix-p "pi-pair:v1:" title))
      (pi--adapter-request session request)
      t)
     ((and (pi-pair--control-title-p title)
           (or (equal method "select")
               (and (equal method "input") (pi-pair--separate-control-p session title))))
      (let ((buffer
             (if (equal method "select")
                 (pi-pair--open-control
                  session request :title title
                  :options (pi--pair-labels (alist-get 'options request)) :values (alist-get 'options request)
                  :callback (lambda (choice)
                              (when (equal title "Options")
                                (when choice
                                  ;; A destination replaces old menus; Esc leaves them untouched.
                                  (dolist (other (pi-dialog-buffers session))
                                    (with-current-buffer other
                                      (when (and (not pi-dialog--questions) (not pi-dialog--permission)
                                                 (pi-pair--control-title-p pi-dialog--title)
                                                 (not (string-suffix-p " › Allow write" pi-dialog--title)))
                                        (pi-dialog-cancel)))))
                                (pi--draw-widgets session))
                              (pi--respond session id (if (and choice (not (equal choice "Exit Pair")))
                                                         `((value . ,choice)) '((cancelled . t))))
                              (when (equal choice "Exit Pair") (pi-pair-exit))))
               (pi-pair--open-control
                session request :title title
                :questions (list (list "Input" (or (alist-get 'placeholder request) "Your request") nil))
                :callback (lambda (answers)
                            (pi--respond session id (if answers `((value . ,(caar answers))) '((cancelled . t)))))))))
        (when (equal method "input")
          (with-current-buffer buffer (pi-dialog--start-typing ""))))
      t))))

(defun pi-pair--presentation (session part &optional value)
  "Contribute SESSION's Pair presentation PART, optionally using VALUE."
  (pcase part
    ('border (when (pi--pair-heading session) 'pi-pair-border))
    ('panel
     (when-let ((heading (pi--pair-heading session)))
       (pi--pair-panel session heading (max 1 value))))
    ('dialog-hint (when (and (pi-pair--pairing-p session) (buffer-live-p value)
                            (with-current-buffer value (equal pi-dialog--title "Options")))
                    "C-c C-x exit"))
    ('hide-widget (equal value "pi-pair"))
    ('hide-status (equal value "pair"))
    ('working (when (pi--pair-active-p session) " Pairing…"))
    ('asking (when-let ((heading (and (not (pi--pair-active-p session))
                                     (pi--pair-heading session))))
               (propertize heading 'face 'pi-footer-dim)))
    ('options (when (pi--pair-active-p session) (pi--pair-labels value)))))

(defun pi-pair--status-changed (session key old)
  "Release SESSION's pending controls when its Pair status KEY disappears.
OLD is the previous status.  Backend Pair exit does not clear annotations."
  (when (and (equal key "pair") (not (pi--pair-active-p session)))
    (setf (alist-get "pi-pair" (pi-session-widgets session) nil 'remove #'equal) nil)
    (when old
      (pi-dialog-cancel-all session)
      (pi--cancel-answer session))))

(defun pi--pair-exit-command-p (text)
  "Return non-nil if TEXT invokes Pair's exit control."
  (let ((case-fold-search nil))
    (and (stringp text)
         (string-match-p "\\`/pair[ \t\n]+--control[ \t\n]+exit[ \t\n]*\\'" text))))

(defun pi-pair--validate-prompt (session text)
  "Check SESSION's unsaved specs before ordinary TEXT, not backend controls."
  (unless (or (equal (string-trim text) "/pair")
              (string-match-p "\\`/pair[ \t\n]+--control\\(?:[ \t\n]\\|\\'\\)" (string-trim text)))
    (pi--check-unsaved-specs session)))

(defun pi-pair--request (session type fields send fail)
  "Clear SESSION's queues before an exit prompt TYPE/FIELDS.
SEND continues once; FAIL retains the draft and blocks exit."
  (when (and (equal type "prompt")
             (pi--pair-exit-command-p (alist-get 'message fields)))
    (pi--request
     session "clear_queue" nil
     (lambda (data)
       (let ((queued (append (alist-get 'steering data) (alist-get 'followUp data))))
         (when queued
           (pi--notice session
                       (concat "Cancelled queued Pair input (draft unchanged)\n\n"
                               (string-join queued "\n\n")) 'pi-warning)))
       (funcall send))
     fail)
    t))

(defvar-local pi-pair--advertised nil
  "Non-nil when this chat's current child was launched with editor support.")

(defun pi-pair--prepare (_session)
  "Advertise this opted-in chat only after its local handlers are installed."
  (setq pi-pair--advertised t)
  (setenv "PI_PAIR_EDITOR" "emacs"))

(defun pi-pair--lifecycle (session event)
  "Clean SESSION's Pair-owned state at lifecycle EVENT boundaries."
  (pi-clear-highlight session)
  (when (memq event '(exit kill))
    (setq pi-pair--advertised nil)
    (pi--clear-annotations session '((all . t)))
    (dolist (buffer (buffer-list))
      (with-current-buffer buffer
        (when (and (eq pi--session session) pi--context-note)
          ;; Detach live source markers but retain unsent reply text for recovery.
          (mapc (lambda (marker) (set-marker marker nil)) (cdr pi--context-note))))))
  nil)

(defun pi-chat-list ()
  "Open Pair tasks in the prompt, or reload from the transcript."
  (interactive)
  (if (or (pi--in-prompt-p) (pi-dialog-at-point-p) (derived-mode-p 'pi-dialog-mode))
      (pi-pair-tasks)
    (pi-reload)))

(defvar-keymap pi-pair-mode-map
  :doc "Pair controls for an opted-in chat."
  "C-c C-a" #'pi-pair-approve
  "C-c C-p" #'pi-pair-menu
  "C-c C-o" #'pi-pair-options
  "C-c C-l" #'pi-chat-list
  "C-c C-s" #'pi-pair-profile
  "C-c C-x" #'pi-pair-exit)

(define-minor-mode pi-pair-control-mode
  "Keep Pair shortcuts available in this session's separate control picker."
  :lighter nil :keymap pi-pair-mode-map)

(defvar-keymap pi-pair-command-map
  :doc "Optional Pair commands, suitable for a plain Emacs or Doom prefix."
  "p" #'pi-pair-menu
  "a" #'pi-pair-approve
  "l" #'pi-pair-tasks
  "s" #'pi-pair-profile
  "x" #'pi-pair-exit
  "h" #'pi-clear-highlight)

(defconst pi-pair--hooks
  '((pi-process-prepare-hook . pi-pair--prepare)
    (pi-ui-request-functions . pi-pair--ui-request)
    (pi-custom-message-functions . pi-pair--message)
    (pi-presentation-functions . pi-pair--presentation)
    (pi-status-changed-hook . pi-pair--status-changed)
    (pi-before-prompt-hook . pi-pair--validate-prompt)
    (pi-request-functions . pi-pair--request)
    (pi-session-lifecycle-hook . pi-pair--lifecycle))
  "Native integration hooks owned by each opted-in chat.")

(define-minor-mode pi-pair-mode
  "Opt this chat into Pair using its existing session and process.
Enable before launch, or deliberately restart an existing child to negotiate.
Never disable handlers for a live advertised connection.  Exiting backend
Pair is independent of this mode and retains its editor safety connection."
  :lighter nil :keymap pi-pair-mode-map :group 'pi
  (unless (and pi--session (eq (current-buffer) (pi-session-transcript pi--session)))
    (setq pi-pair-mode nil)
    (user-error "Enable Pair in an existing Pi chat"))
  (when (and (not pi-pair-mode) pi-pair--advertised (pi--live-p pi--session))
    (setq pi-pair-mode t)
    (user-error "Stop this advertised Pi connection before disabling Pair integration"))
  (if pi-pair-mode
      (progn
        (unless pi--pair-annotations
          (setq pi--pair-annotations (make-hash-table :test #'equal)))
        (dolist (entry pi-pair--hooks) (add-hook (car entry) (cdr entry) nil t))
        (add-hook 'pi-source-escape-functions #'pi--escape-highlight)
        (pi-pair--refresh-tints))
    (pi-pair--lifecycle pi--session 'kill)
    (dolist (entry pi-pair--hooks) (remove-hook (car entry) (cdr entry) t)))
  (pi--update-status pi--session))

(defun pi-pair--enable ()
  "Opt the current chat into Pair without launching or restarting Pi."
  (pi-pair-mode 1))

(defun pi-pair-setup ()
  "Enable Pair for future and existing chats, without restarting any child.
Call before M-x pi.  Existing processes need an explicit restart to negotiate."
  (interactive)
  (add-hook 'pi-chat-created-hook #'pi-pair--enable)
  (dolist (buffer (buffer-list))
    (with-current-buffer buffer
      (when (and pi--session (eq buffer (pi-session-transcript pi--session)))
        (pi-pair-mode 1)))))

(defun pi-pair-unload-function ()
  "Refuse live library unload; close chats and restart Emacs to upgrade safely."
  (user-error "Pair hot unload is unsupported; close chats and restart Emacs"))

(provide 'pi-pair)
;;; pi-pair.el ends here
