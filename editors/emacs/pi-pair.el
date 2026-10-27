;;; pi-pair.el --- Plan and Work controls and the pairing adapter for pi -*- lexical-binding: t; -*-

;; Author: Vincent Orr <vincent@cmdv.me>
;; URL: https://github.com/Cmdv/pi-pair/tree/main/editors/emacs
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1") (pi "0.2.0"))
;; Keywords: tools, ai
;; SPDX-License-Identifier: GPL-3.0-or-later

;;; Commentary:
;; The pi-pair adapter: the handshake and the requests the core sends to the
;; editor (show, annotate, present, clear, open, buffer_state, ask), and the
;; Plan/Work composer: its heading, contextual shortcuts and controls, and
;; the check for unsaved plan buffers.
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
(unless (and (fboundp 'pi--separate-dialog-window) (fboundp 'pi-context-warn))
  (error "pi-pair notes and busy controls require updated native Pi; update the frontend and restart Emacs"))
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

;; ── Review: recorded changes, read-only ─────────────────────────────────

(defconst pi-pair--uuid
  "\\`[a-f0-9]\\{8\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{12\\}\\'"
  "A diff id: a snapshot identity, never a grant.")

(defvar-local pi-pair--review nil
  "This chat's open Pair review: a plist of :id, :files (those with text),
:index (the file shown) and :view (its `pi-review-show' session).")

(defvar-local pi-pair--review-owner nil
  "The session whose Pair review this preview buffer belongs to.")

(defun pi-pair--diff-files (args)
  "Validate read-only recorded/proposed diff ARGS; return their files."
  (pi--adapter-fields args '(phase id request task partial files))
  (let-alist args
    (unless (and (member .phase '("review" "proposal")) (stringp .id) (string-match-p pi-pair--uuid .id)
                 (natnump .request) (> .request 0) (memq .partial '(t :json-false))
                 (or (eq .task :json-null) (and (stringp .task) (not (string-empty-p .task))))
                 (vectorp .files) (<= 1 (length .files) 64))
      (user-error "Invalid diff"))
    (seq-map (lambda (file)
               (unless (and (consp file)
                            (cl-every (lambda (field) (memq (car-safe field) '(path before after requests changedSince unavailable why))) file)
                            (or (pi--safe-relative-path-p (alist-get 'path file))
                                (and (equal .phase "proposal") (stringp (alist-get 'path file))
                                     (not (string-match-p "[[:cntrl:]]" (alist-get 'path file)))
                                     (file-name-absolute-p (alist-get 'path file))))
                            (let-alist file
                              (and (or (null .why) (and (stringp .why) (string-match-p "[^ \t\n]" .why) (<= (length .why) 300)))
                                   (if (assq 'unavailable file)
                                       (and (stringp .unavailable) (not (assq 'before file)) (not (assq 'after file)))
                                     (and (or (eq .before :json-null) (stringp .before)) (stringp .after)
                                          (not (equal .before .after)))))))
                 (user-error "Invalid diff file"))
               file)
             .files)))

(defun pi-pair--review-show (session)
  "Show the current file of SESSION's Pair review beside the chat, read-only.
Only Pair's own preview panes change; focus stays where it is."
  (pi--in-transcript session
    (let* ((files (plist-get pi-pair--review :files))
           (index (plist-get pi-pair--review :index))
           (file (nth index files))
           (path (alist-get 'path file))
           (why (alist-get 'why file))
           (position (if (cdr files) (format " (%d/%d · n/p file)" (1+ index) (length files)) ""))
           (escape (lambda (text) (string-replace "%" "%%" text)))
           (before (alist-get 'before file)))
      (when-let ((view (plist-get pi-pair--review :view))) (pi-review-close view))
      (let ((view (pi-review-show
                   path (if (eq before :json-null) "" before) (alist-get 'after file)
                   (list (funcall escape (format "BEFORE: %s%s · read-only; Esc closes" path position))
                         (funcall escape (format "AFTER%s%s" (if (eq (alist-get 'changedSince file) t) " (changed since)" "")
                                                 (if why (concat " — " why) "")))))))
        (setq pi-pair--review (plist-put pi-pair--review :view view))
        (dolist (buffer (pi-review--session-buffers view))
          (with-current-buffer buffer
            (setq pi-pair--review-owner session)
            (pi-pair-review-mode 1)))
        view))))

(defun pi-pair--review-open (session args)
  "Open diff ARGS for SESSION, replacing its earlier Pair review."
  (let* ((files (pi-pair--diff-files args))
         (shown (seq-remove (lambda (file) (assq 'unavailable file)) files))
         (omitted (mapconcat (lambda (file) (format "%s: %s" (alist-get 'path file) (alist-get 'unavailable file)))
                             (seq-filter (lambda (file) (assq 'unavailable file)) files) "; ")))
    (unless shown (user-error "No review snapshots can be displayed. %s" omitted))
    (pi-pair--review-close session)
    (pi--in-transcript session
      (setq pi-pair--review (list :id (alist-get 'id args) :files shown :index 0)))
    (pi-pair--review-show session)
    (unless (string-empty-p omitted) (message "Pair review omitted: %s" omitted))))

(defun pi-pair--review-close (session &optional id)
  "Close SESSION's Pair review, only if it is ID's when given.
Its preview panes go; developer windows and buffers stay."
  (pi--in-transcript session
    (when (and pi-pair--review (or (null id) (equal id (plist-get pi-pair--review :id))))
      (when-let ((view (plist-get pi-pair--review :view))) (pi-review-close view))
      (setq pi-pair--review nil))))

(defun pi-pair-review-next (&optional step)
  "Show the next file of this Pair review, or STEP files on."
  (interactive)
  (let ((session pi-pair--review-owner))
    (pi--in-transcript session
      (unless pi-pair--review (user-error "This Pair review has closed"))
      (let ((count (length (plist-get pi-pair--review :files))))
        (setq pi-pair--review (plist-put pi-pair--review :index
                                         (mod (+ (plist-get pi-pair--review :index) (or step 1)) count)))))
    (when-let ((view (pi-pair--review-show session)))
      (select-window (car (pi-review--session-windows view))))))

(defun pi-pair-review-previous ()
  "Show the previous file of this Pair review."
  (interactive)
  (pi-pair-review-next -1))

(defvar-keymap pi-pair-review-mode-map
  :doc "Step through the files of a Pair review."
  "n" #'pi-pair-review-next
  "p" #'pi-pair-review-previous)

(define-minor-mode pi-pair-review-mode
  "A Pair review's preview pane: n and p step through its files."
  :lighter nil :keymap pi-pair-review-mode-map)

(defvar-local pi-pair--note-results nil
  "Acknowledgements for this connection's pending note actions.")

(defun pi-pair--note-action (session args)
  "Send note action ARGS through SESSION; refuse locally on any failed acknowledgement."
  (unless (pi--pi-command-p session "pair") (user-error "This backend does not offer Pair note actions"))
  (let ((id (format "note-%s-%s" (float-time) (random))))
    (pi--in-transcript session
      (unless pi-pair--note-results (setq pi-pair--note-results (make-hash-table :test #'equal)))
      (puthash id :pending pi-pair--note-results))
    (unwind-protect
        (progn
          (pi--request-sync session "prompt"
                            `((message . ,(concat "/pair --control note "
                                                   (json-encode `((id . ,id) (args . ,args)))))))
          (let ((result (pi--in-transcript session (gethash id pi-pair--note-results))))
            (when (eq result :pending) (user-error "Note action was not acknowledged; draft retained"))
            (unless (eq (alist-get 'ok result) t)
              (user-error "%s" (or (alist-get 'error result) "Note action failed; draft retained")))
            result))
      (pi--in-transcript session (remhash id pi-pair--note-results)))))

(defun pi--adapter-request (session request)
  "Handle a pi v2 adapter REQUEST, replying once on its original connection."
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
        (pcase (string-remove-prefix "pi-pair:v2:" (alist-get 'title request))
          ("handshake"
           (pi--adapter-fields args '(version coreVersion))
           (unless (and (numberp (alist-get 'version args)) (= (alist-get 'version args) 2)
                        (stringp (alist-get 'coreVersion args))
                        (not (string-empty-p (alist-get 'coreVersion args))))
             (user-error "Invalid handshake"))
           (funcall reply
                                     `((version . 2) (editor . "emacs")
                                       (capabilities . ["show" "present" "annotate" "clear" "buffer_state" "ask" "open" "diff" "diff_close" "note_upsert" "note_status" "note_remove" "notes_show"])
                                       (showWhenOff . ,(if pi-show-code-when-off t :json-false)))))
          ("note_upsert"
           (pi-pair--upsert-note session args)
           (funcall reply '((ok . t))))
          ("note_status"
           (pi--adapter-fields args '(plan id warning))
           (unless (and (pi-pair--note-plan-p (alist-get 'plan args))
                        (stringp (alist-get 'id args)) (stringp (alist-get 'warning args))
                        (<= (length (alist-get 'warning args)) 4096)) (user-error "Invalid note status"))
           (when-let ((note (gethash (alist-get 'id args) (pi-pair-annotations session))))
             (when (equal (overlay-get note 'pi-plan) (alist-get 'plan args))
               (pi-pair--note-warning note (alist-get 'warning args))))
           (funcall reply '((ok . t))))
          ("note_remove"
           (pi--adapter-fields args '(plan ids))
           (unless (pi-pair--note-plan-p (alist-get 'plan args)) (user-error "Invalid note plan"))
           ;; Validate all ids before removing only the matching plan's overlays.
           (let ((ids (alist-get 'ids args)))
             (unless (and (vectorp ids) (> (length ids) 0)
                          (seq-every-p (lambda (id) (and (stringp id) (< 0 (length id) 257))) ids)
                          (= (length ids) (length (seq-uniq ids)))) (user-error "Invalid note ids"))
             (seq-doseq (id ids)
               (when-let ((note (gethash id (pi-pair-annotations session))))
                 (when (equal (overlay-get note 'pi-plan) (alist-get 'plan args)) (pi--note-delete note)))))
           (funcall reply '((ok . t))))
          ("notes_show"
           ;; NOTE, when given, opens on itself; otherwise the latest request's notes open.
           (pi--adapter-fields args (when args '(note)))
           (when (and args (not (and (stringp (alist-get 'note args)) (< 0 (length (alist-get 'note args)) 257))))
             (user-error "Invalid note id"))
           (let ((note (or (and args (gethash (alist-get 'note args) (pi-pair-annotations session)))
                           (pi--notes-latest session) (user-error "No notes to show"))))
             (pi--note-open note)
             (pi--open-code session (overlay-buffer note) (overlay-start note) t)
             ;; The list opens on this note, so its explanation shows and n/p walks the rest.
             (select-window (with-selected-window (get-buffer-window (overlay-buffer note) t) (pi--locations-open session note)))
             (pi--locations-sync))
           (funcall reply '((ok . t))))
          ("note_result"
           (pi--adapter-fields args '(id result))
           (let ((id (alist-get 'id args)) (result (alist-get 'result args)))
             (unless (and (stringp id)
                          (pi--in-transcript session (and pi-pair--note-results (eq (gethash id pi-pair--note-results) :pending)))
                          (listp result)
                          (if (eq (alist-get 'ok result) t)
                              (and (cl-every (lambda (field) (memq (car field) '(ok token))) result)
                                   (or (not (assq 'token result)) (and (stringp (alist-get 'token result)) (not (string-empty-p (alist-get 'token result))))))
                            (and (eq (alist-get 'ok result) :json-false)
                                 (stringp (alist-get 'error result))))) (user-error "Invalid note acknowledgement"))
             (pi--in-transcript session (puthash id result pi-pair--note-results)))
           (funcall reply '((ok . t))))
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
          ("diff"
           (pi-pair--review-open session args)
           (funcall reply '((ok . t))))
          ("diff_close"
           (pi--adapter-fields args '(id))
           (unless (and (stringp (alist-get 'id args)) (string-match-p pi-pair--uuid (alist-get 'id args)))
             (user-error "Invalid diff_close id"))
           (pi-pair--review-close session (alist-get 'id args))
           (funcall reply '((ok . t))))
          ("ask"
           (let ((questions (pi--ask-questions args)))
             (pi-pair--open-control
              session request
              :questions questions
              :title (or (alist-get 'title args) "Pair question")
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

;; ── Plan and Work controls ──────────────────────────────────────────────

(defun pi--pair-active-p (session)
  "Return non-nil when SESSION has the core's active Pair status."
  (gethash "pair" (pi-session-statuses session)))

(defun pi--pair-labels (options)
  "Decorate OPTIONS with task status and discoverable control shortcuts."
  (mapcar (lambda (option)
            (let* ((label (cond
                           ;; Complete or settled (✓) tasks are green; a row the core marks ⊘ is not available yet.
                           ((and (stringp option) (string-match-p " · \\(?:Complete\\|✓\\)\\(?: ·\\|$\\)" option))
                            (propertize option 'face 'pi-pair-complete))
                           ((and (stringp option) (string-prefix-p "⊘ " option)) (propertize option 'face 'pi-footer-dim))
                           ;; A bold-only line under a fold row, such as a brief's Done when, is a heading, in the face the page's bold title gets.
                           ((and (stringp option) (string-match "\\` \\{4,\\}\\(\\*\\*\\)\\([^*]+\\)\\*\\*\\'" option))
                            (concat (substring option 0 (match-beginning 1)) (propertize (match-string 2 option) 'face (if (and (require 'markdown-mode nil t) (facep 'markdown-bold-face)) 'markdown-bold-face 'bold))))
                           (t option)))
                   (command (pcase option
                              ("Home" #'pi-pair-menu)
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

(defun pi--pair-fit (heading width)
  "Fit the core's HEADING into WIDTH.
When it is too wide, the task comes first with its status label, then who
writes, then the rest: Pair, the plan and the view."
  (if (<= (string-width heading) width) heading
    (let* ((parts (split-string heading " · " t))
           (critical (append (seq-filter (lambda (part) (string-match-p "\\`Task [0-9]+\\(?::\\|\\'\\)" part)) parts)
                             (seq-filter (lambda (part) (member part '("Working" "Paused" "Ready for review" "Complete"))) parts)
                             (seq-filter (lambda (part) (member part '("user writes" "model writes"))) parts)))
           (rest (seq-remove (lambda (part) (member part critical)) parts)))
      (truncate-string-to-width (string-join (append critical rest) " · ") width nil nil "…"))))

(defun pi-pair--pending-control (session)
  "Return the buffer of SESSION's open Pair menu or question: the chat itself
when it is inline, or its own picker."
  (seq-find (lambda (buffer)
              (with-current-buffer buffer
                (and (not pi-dialog--resolved)
                     (pi-pair--control-title-p (or pi-dialog--heading pi-dialog--title)))))
            (pi-dialog-buffers session)))

(defun pi--pair-panel (session heading width)
  "Render SESSION's HEADING with only the menu entry shortcut at WIDTH."
  (let* ((context (if (pi--pair-active-p session) heading "Pair"))
         (controls (and (pi--pair-active-p session) "C-c C-o Options"))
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
The core decides whether the control applies now."
  (let ((session (pi--current-session)))
    (unless (buffer-local-value 'pi-pair-mode (pi-session-transcript session))
      (user-error "Enable pi-pair-mode in this chat first"))
    (unless (pi--pair-active-p session) (user-error "Pair is inactive"))
    ;; Registered extension commands execute immediately; without /pair the text would become a prompt to the model.
    (unless (pi--pi-command-p session "pair")
      (user-error "This Pi backend does not offer /pair"))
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

(defun pi-pair--menu-page-p (buffer)
  "Non-nil when BUFFER's pending Pair control is a menu page, not a question or text input."
  (with-current-buffer buffer
    (and (not pi-dialog--questions)
         (not (string-prefix-p "Pair question" (or pi-dialog--heading pi-dialog--title ""))))))

(defun pi-pair-options ()
  "Open Pair's Options.
Over an open Pair menu page, the core opens Options and Back returns to that
page; an open question or text input takes the composer's place again instead.
Otherwise Options opens in the composer's place; the draft it covers is kept.
With Pair off, keep native transcript focus."
  (interactive)
  (let ((session (pi--current-session)))
    (cond
     ((not (pi--pair-active-p session)) (pi-focus-transcript))
     ((when-let ((buffer (pi-pair--pending-control session)))
        (cond
         ;; U+000F asks the core for Options over this page; it is never a row's label.
         ((pi-pair--menu-page-p buffer) (with-current-buffer buffer (pi-dialog--finish (string #x0f))))
         ((eq buffer (pi-session-transcript session)) (with-current-buffer buffer (pi-focus-dialog)))
         (t (when-let ((window (get-buffer-window buffer))) (select-window window))))
        t))
     (t (pi--request session "prompt" '((message . "/pair --control menu")))))))

(defun pi-pair-exit ()
  "Exit Pair and cancel its outstanding work, keeping the chat draft."
  (interactive)
  (pi--pair-control "/pair --control exit"))

(defconst pi--plan-directory ".pi/pi-pair/specs/"
  "Where Pi keeps plans; retain the existing directory for saved-plan compatibility.")

(defun pi--unsaved-plans (session)
  "Return modified buffers visiting plans in SESSION's project."
  (let ((plans (expand-file-name pi--plan-directory (pi-session-directory session))))
    (seq-filter (lambda (buffer)
                  (let ((file (buffer-file-name buffer)))
                    (and file (buffer-modified-p buffer) (file-in-directory-p file plans))))
                (buffer-list))))

(defun pi--check-unsaved-plans (session)
  "Ask what to do about SESSION's unsaved plans before sending.
Save them, send anyway, or signal a `user-error' so nothing is sent."
  (when-let ((buffers (pi--unsaved-plans session)))
    (pcase (car (read-multiple-choice
                 (format "Unsaved plan %s; the model reads the saved file"
                         (mapconcat #'buffer-name buffers ", "))
                 '((?s "save and send" "Save the plan, then send")
                   (?a "send anyway" "Send; the model won't see the unsaved changes")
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
(defface pi-pair-complete '((t :inherit success))
  "Tasks the developer has completed, or whose brief is settled in Plan, in Pair's lists." :group 'pi)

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
  "Handle Pair MESSAGE and TEXT for SESSION, drawing only visible messages."
  (when (equal (alist-get 'customType message) "pi-pair")
    (when (eq (alist-get 'display message) t)
      (pi--insert session 'pair :text text :renderer #'pi-render--pair
                  :label (alist-get 'badge (alist-get 'details message))))
    t))

(defun pi-pair--control-title-p (title)
  "Return non-nil for a Pair control or question TITLE."
  (and (stringp title) (or (member title '("Pair" "Home" "Pair question"))
                           (string-prefix-p "Pair question\n" title)
                           (string-prefix-p "Pair › " title) (string-prefix-p "Home › " title))))

(defun pi-pair--separate-control-p (session title)
  "Keep controls independent during activity; idle ones, Respond included, open inline."
  (and (pi-pair--control-title-p title)
       (or (pi-session-busy session) (pi-session-answer session) (pi-dialog-buffers session))))

(defun pi-pair--spaced (title)
  "TITLE with an empty line between its breadcrumb and the text beneath it."
  (if (string-match "\n" title) (replace-match "\n\n" t t title) title))

(defun pi-pair--open-control (session request &rest arguments)
  "Open Pair controls without answering SESSION's pending questions or permissions."
  (let* ((title (plist-get arguments :title))
         (separate (pi-pair--separate-control-p session title))
         ;; Home is the breadcrumb's first step, and an empty line sets the breadcrumb apart from the page's text, as in the terminal.
         (arguments (if (and title (string-match-p "\\`Pair\\(?: ›\\|\\'\\)" title))
                        (plist-put arguments :title (pi-pair--spaced (concat "Home" (substring title 4))))
                      arguments))
         (buffer (apply #'pi--open-dialog session request :separate separate arguments)))
    (when separate
      (with-current-buffer buffer (pi-pair-control-mode 1)))
    buffer))

(defun pi-pair--ui-request (session request)
  "Claim SESSION's v2 REQUEST and isolate busy Pair menus from model-owned UI."
  (let ((title (alist-get 'title request))
        (method (alist-get 'method request))
        (id (alist-get 'id request)))
    (cond
     ((and (equal method "input") (stringp title) (string-prefix-p "pi-pair:v2:" title))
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
                              (pi--respond session id (if (and choice (not (equal choice "Exit Pair")))
                                                         `((value . ,choice)) '((cancelled . t))))
                              (when (equal choice "Exit Pair") (pi-pair-exit))))
               (pi-pair--open-control
                session request :title title
                :questions (list (list "Input" (or (alist-get 'placeholder request) "User request") nil))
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
    ('hide-widget (equal value "pi-pair"))
    ('hide-status (equal value "pair"))
    ('working (when (pi--pair-active-p session) " Model responding…"))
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
  "Check SESSION's unsaved plans before ordinary TEXT, not backend controls."
  (unless (or (equal (string-trim text) "/pair")
              (string-match-p "\\`/pair[ \t\n]+--control\\(?:[ \t\n]\\|\\'\\)" (string-trim text)))
    (pi--check-unsaved-plans session)))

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
    (pi-pair--review-close session)
    (setq pi-pair--advertised nil)
    (pi--clear-annotations session '((all . t)))
    (dolist (buffer (buffer-list))
      (with-current-buffer buffer
        (when (and (eq pi--session session) pi--context-note)
          ;; Detach live source markers but retain unsent reply text for recovery.
          (mapc (lambda (marker) (set-marker marker nil)) (cdr pi--context-note))))))
  nil)

(defvar-keymap pi-pair-mode-map
  :doc "Pair controls for an opted-in chat."
  "C-c C-p" #'pi-pair-menu
  "C-c C-o" #'pi-pair-options
  "C-c C-x" #'pi-pair-exit)

(define-minor-mode pi-pair-control-mode
  "Keep Pair shortcuts available in this session's separate control picker."
  :lighter nil :keymap pi-pair-mode-map)

(defvar-keymap pi-pair-command-map
  :doc "Optional Pair commands, suitable for a plain Emacs or Doom prefix."
  "p" #'pi-pair-menu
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
  (keymap-set pi-command-map "l" #'pi-notes-toggle)
  (dolist (buffer (buffer-list))
    (with-current-buffer buffer
      (when (and pi--session (eq buffer (pi-session-transcript pi--session)))
        (pi-pair-mode 1)))))

(defun pi-pair-unload-function ()
  "Refuse live library unload; close chats and restart Emacs to upgrade safely."
  (user-error "Pair hot unload is unsupported; close chats and restart Emacs"))

(provide 'pi-pair)
;;; pi-pair.el ends here
