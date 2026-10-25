;;; pi-pair-show.el --- Showing and annotating code for pi-pair -*- lexical-binding: t; -*-

;; SPDX-License-Identifier: GPL-3.0-or-later

;;; Commentary:
;; How the pi-pair core's `pair_show_code' appears in Emacs: highlighted
;; ranges, persistent notes with their popups, panes and navigation, and the
;; path checks that keep every range inside the project.

;;; Code:
(require 'cl-lib)
(require 'seq)
(require 'subr-x)
(require 'project)
(require 'pi-review)
(require 'pi-session)
(require 'pi-status)
(require 'pi-input)

;; Old overlay popups may still be live when this library is reloaded.
(declare-function popup-delete "popup")
(declare-function posframe-workable-p "posframe")
(declare-function posframe-show "posframe")
(declare-function posframe-delete "posframe")
(declare-function posframe-poshandler-point-top-left-corner "posframe")
(defvar posframe-mouse-banish-function)
(defvar evil-state)
;; Defined in modules that load after this one, or in pi.el, which loads them all.
(declare-function pi--display-rows "pi" (window))
(declare-function pi-pair--note-action "pi-pair" (session args))
(defvar pi-side)

;; ── Faces ───────────────────────────────────────────────────────────────

(defface pi-note-highlight '((t :inherit pi-code-highlight))
  "Soft annotation background, preserving source syntax colours."
  :group 'pi)

;; `defface' alone leaves the old default in place on library reload.
(face-spec-set 'pi-note-highlight '((t :inherit pi-code-highlight)) 'face-defface-spec)

(defface pi-note-popup '((t :inherit (pi-tool-pending default)))
  "Note body tint, including the last-resort echo-area note."
  :group 'pi)

(defface pi-note-key '((t :inherit error))
  "A key named in the notes list's footer, such as the r of reply."
  :group 'pi)

(face-spec-set 'pi-note-key '((t :inherit error)) 'face-defface-spec)

(defun pi--keys-hint (keys)
  "Return KEYS, a list of (KEY . LABEL), as footer text with each key coloured.
A one-letter key that is its label's first letter is coloured in the word."
  (mapconcat (lambda (entry)
               (let ((key (car entry)) (label (cdr entry)))
                 (if (and (= (length key) 1) (eq (aref key 0) (aref label 0)))
                     (concat (propertize key 'face 'pi-note-key) (substring label 1))
                   (concat (propertize key 'face 'pi-note-key) " " label))))
             keys " · "))

(defun pi--note-plain (text)
  "Return TEXT without Markdown fence lines, which a note box shows literally."
  (string-join (seq-remove (lambda (line) (string-match-p "\\`[ \t]*```[[:alnum:]_+-]*[ \t]*\\'" line))
                           (split-string text "\n"))
               "\n"))

;; ── Showing code ────────────────────────────────────────────────────────

(defvar-local pi--pair-annotations nil
  "This chat's notes, including detached overlays with saved file locations.")

(defvar-local pi--pair-highlights nil
  "This opted-in chat's transient highlight overlays.")

(defvar-local pi--pair-preview nil
  "This chat's owned source preview window and its origin.")

(defvar-local pi--pair-preview-buffers nil
  "File buffers opened only for this chat's annotations.")

(defvar-local pi--preview-owner nil
  "Chat owning this disposable file buffer, or nil once kept.")

(defvar-local pi--preview-name nil
  "Ordinary buffer name to restore when this preview is kept.")

(cl-defstruct (pi--note-preview (:constructor pi--make-note-preview))
  window origin point start shown)

(defun pi-pair-annotations (session)
  "Return SESSION's annotation table, owned by its Pair integration."
  (when (buffer-live-p (pi-session-transcript session))
    (buffer-local-value 'pi--pair-annotations (pi-session-transcript session))))

(defun pi-pair-highlights (session)
  "Return SESSION's transient highlights, or nil without integration."
  (when (buffer-live-p (pi-session-transcript session))
    (buffer-local-value 'pi--pair-highlights (pi-session-transcript session))))

(defun pi--set-pair-highlights (session overlays)
  "Set SESSION's transient highlights to OVERLAYS."
  (pi--in-transcript session (setq pi--pair-highlights overlays)))

(gv-define-simple-setter pi-pair-highlights pi--set-pair-highlights)

(defun pi--adapter-fields (args fields)
  "Require ARGS to contain exactly FIELDS."
  (unless (and (listp args) (= (length args) (length fields))
               (cl-every (lambda (field) (assq field args)) fields))
    (user-error "Invalid adapter fields")))

(defface pi-code-highlight '((t :extend t))
  "Code Pi is pointing at; a soft background preserving syntax colours."
  :group 'pi)

(defun pi-clear-highlight (&optional session)
  "Clear the shown code highlights belonging to SESSION or the current chat."
  (interactive)
  (let ((session (or session (pi--current-session))))
    (mapc #'delete-overlay (pi-pair-highlights session))
    (setf (pi-pair-highlights session) nil)))

(defun pi--escape-highlight ()
  "Dismiss highlights for this chat or source buffer via Doom's Escape hook.
Return non-nil only when a live highlight was cleared."
  (let (cleared)
    (dolist (entry pi--sessions cleared)
      (let* ((session (cdr entry))
             (buffers (delq nil (mapcar #'overlay-buffer (pi-pair-highlights session)))))
        (when (and buffers
                   (or (eq pi--session session)
                       (memq (current-buffer) buffers)))
          (pi-clear-highlight session)
          (setq cleared t))))))

(defun pi--code-location (session path start end &optional preview)
  "Return (BUFFER BEGIN END) for PATH and inclusive lines START to END.
Resolve containment before opening; preserve unsaved text.  PREVIEW makes a
newly visited file disposable until the developer keeps or edits it."
  (let ((directory (pi-session-directory session)))
    (let ((file (expand-file-name path directory)))
      (when (or (file-remote-p directory) (file-remote-p file))
        (user-error "Only local project files can be shown"))
      (setq file (file-truename file))
      (unless (and (not (file-remote-p file)) (file-in-directory-p file directory))
        (user-error "File is outside this session's project"))
      (unless (and (file-regular-p file) (file-readable-p file))
        (user-error "File is not a readable regular file: %s" path))
      (when (and large-file-warning-threshold
                 (> (file-attribute-size (file-attributes file)) large-file-warning-threshold))
        (user-error "File is too large to open automatically: %s" path))
      (let* ((enable-local-variables :safe)
             (enable-local-eval nil)
             (existing (find-buffer-visiting file))
             (buffer (or existing (find-file-noselect file t)))
             begin finish)
        (with-current-buffer buffer
          (cond ((and preview (not existing)) (pi--preview-track session))
                ((and pi--preview-owner (or (not preview) (not (eq session pi--preview-owner))))
                 (pi--preview-keep)))
          (when (buffer-narrowed-p) (user-error "Widen the source buffer before showing code"))
          (save-excursion
            (goto-char (point-min))
            (when (search-forward "\0" nil t) (user-error "Cannot show binary code"))
            (when (> end (max 1 (line-number-at-pos (max (point-min) (1- (point-max))))))
              (user-error "Line %d is past the end of %s" end path))
            (goto-char (point-min))
            (forward-line (1- start))
            (setq begin (point))
            (forward-line (1+ (- end start)))
            (setq finish (point))))
        (list buffer begin finish)))))

(defun pi--open-code (session buffer position &optional preview)
  "Show BUFFER at POSITION beside SESSION's chat, keeping keyboard focus.
PREVIEW remembers only the source window it borrows."
  (let ((chat (get-buffer-window (pi-session-transcript session) t)))
    (unless chat (user-error "Show this session's pi window first"))
    ;; Select only temporarily, so another frame/session cannot redirect us.
    (with-selected-window chat
      (let* ((existing (window-list))
             (owned (and preview (pi--in-transcript session pi--pair-preview)))
             (window (if (and owned (window-live-p (pi--note-preview-window owned))
                              (eq (window-parameter (pi--note-preview-window owned) 'pi-note-preview) owned))
                         (pi--note-preview-window owned)
                       (pi-review--main-window))))
        (if preview
            (pi--preview-show session buffer position window (not (memq window existing)))
          (set-window-buffer window buffer)
          (set-window-point window position))
        (with-selected-window window (recenter 2))))))

(defun pi--safe-relative-path-p (path)
  "Return non-nil when PATH is a v1 project-relative path."
  (and (stringp path) (not (string-empty-p path))
       (not (string-prefix-p "/" path))
       (not (string-match-p "[\\:\0-\37]" path))
       (cl-every (lambda (part) (and (not (string-empty-p part))
                                    (not (member part '("." "..")))))
                 (split-string path "/"))))

;; ── Annotation notes ────────────────────────────────────────────────────

(defvar-local pi--notes nil "Annotation overlays in this buffer.")

(defun pi--note-save-location (note)
  "Save NOTE's current lines and row text independently of its source buffer."
  (when-let ((buffer (overlay-buffer note)))
    (with-current-buffer buffer
      (save-restriction
        (widen)
        (save-excursion
          (goto-char (overlay-start note))
          (let ((location (overlay-get note 'pi-location)))
            (setf (alist-get 'start_line location) (line-number-at-pos)
                  (alist-get 'end_line location)
                  (line-number-at-pos (max (overlay-start note) (1- (overlay-end note))))))
          (overlay-put note 'pi-code
                       (string-trim (buffer-substring-no-properties
                                     (line-beginning-position) (line-end-position)))))))))

(defun pi--note-attach (note location)
  "Attach saved NOTE to validated LOCATION, restoring source-local controls."
  (pcase-let ((`(,buffer ,begin ,finish) location))
    (move-overlay note begin finish buffer)
    (with-current-buffer buffer
      (cl-pushnew note pi--notes)
      (add-hook 'post-command-hook #'pi--note-schedule nil t)
      (add-hook 'after-change-functions #'pi--note-changed nil t)
      (add-hook 'kill-buffer-hook #'pi--notes-cleanup nil t)
      (add-hook 'change-major-mode-hook #'pi--notes-cleanup nil t)
      (add-hook 'evil-insert-state-entry-hook #'pi--note-hide nil t)
      (add-hook 'evil-replace-state-entry-hook #'pi--note-hide nil t)
      (add-hook 'evil-normal-state-entry-hook #'pi--note-schedule nil t)
      (pi--note-schedule))
    (pi--note-save-location note)))

(defun pi--note-open (note)
  "Reopen NOTE's file and attach its saved notes without opening other files."
  (unless (overlay-buffer note)
    (let* ((session (overlay-get note 'pi-session))
           (path (alist-get 'path (overlay-get note 'pi-location)))
           (notes (seq-filter
                   (lambda (entry)
                     (and (not (overlay-buffer entry))
                          (equal path (alist-get 'path (overlay-get entry 'pi-location)))))
                   (hash-table-values (pi-pair-annotations session)))))
      (condition-case err
          (let ((locations (mapcar (lambda (entry)
                                     (pi--annotation-location session (overlay-get entry 'pi-location)))
                                   notes)))
            (cl-mapc #'pi--note-attach notes locations))
        (error (pi--preview-prune session) (signal (car err) (cdr err))))))
  note)

(defun pi--preview-track (session)
  "Keep this newly visited buffer private until SESSION releases or keeps it."
  (let ((buffer (current-buffer)))
    (setq pi--preview-owner session pi--preview-name (buffer-name))
    (rename-buffer (format " *pi preview: %s*" pi--preview-name) t)
    (add-hook 'after-change-functions #'pi--preview-keep nil t)
    (add-hook 'window-buffer-change-functions #'pi--preview-adopt nil t)
    ;; Forget ownership before annotation cleanup can try to release this buffer.
    (add-hook 'kill-buffer-hook #'pi--preview-keep -90 t)
    (add-hook 'change-major-mode-hook #'pi--preview-keep -90 t)
    (pi--in-transcript session (push buffer pi--pair-preview-buffers))))

(defun pi--preview-keep (&rest _)
  "Promote this file preview to an ordinary buffer, including on its first edit."
  (when pi--preview-owner
    (let ((owner pi--preview-owner) (name pi--preview-name) (buffer (current-buffer)))
      (setq pi--preview-owner nil pi--preview-name nil)
      (remove-hook 'after-change-functions #'pi--preview-keep t)
      (remove-hook 'window-buffer-change-functions #'pi--preview-adopt t)
      (remove-hook 'kill-buffer-hook #'pi--preview-keep t)
      (remove-hook 'change-major-mode-hook #'pi--preview-keep t)
      (pi--in-transcript owner
        (setq pi--pair-preview-buffers (delq buffer pi--pair-preview-buffers)))
      (rename-buffer name t))))

(defun pi--preview-adopt (window)
  "Keep a preview displayed in WINDOW outside its owner's preview view."
  (when pi--preview-owner
    (let ((preview (pi--in-transcript pi--preview-owner pi--pair-preview)))
      (unless (and preview (eq window (pi--note-preview-window preview))
                   (eq (window-parameter window 'pi-note-preview) preview))
        (pi--preview-keep)))))

(defun pi--preview-remember (preview)
  "Remember PREVIEW's current source as the view to keep on close."
  (dolist (marker (list (pi--note-preview-point preview) (pi--note-preview-start preview)))
    (when (markerp marker) (set-marker marker nil)))
  (let ((window (pi--note-preview-window preview)))
    (with-current-buffer (window-buffer window)
      (setf (pi--note-preview-origin preview) (current-buffer)
            (pi--note-preview-point preview) (copy-marker (window-point window))
            (pi--note-preview-start preview) (copy-marker (window-start window))))))

(defun pi--preview-release (session)
  "Restore only SESSION's still-owned source view, never a whole layout."
  (when-let ((preview (pi--in-transcript session
                       (prog1 pi--pair-preview (setq pi--pair-preview nil)))))
    (let ((window (pi--note-preview-window preview))
          (origin (pi--note-preview-origin preview)))
      (when (and (window-live-p window) (eq (window-parameter window 'pi-note-preview) preview))
        (set-window-parameter window 'pi-note-preview nil)
        (when (eq (window-buffer window) (pi--note-preview-shown preview))
          (cond ((buffer-live-p origin)
                 (set-window-buffer window origin)
                 (set-window-point window (pi--note-preview-point preview))
                 (set-window-start window (pi--note-preview-start preview) t))
                ((eq (window-deletable-p window) t) (delete-window window))
                (t (set-window-buffer window (get-buffer-create "*scratch*"))))))
      (dolist (marker (list (pi--note-preview-point preview) (pi--note-preview-start preview)))
        (when (markerp marker) (set-marker marker nil))))))

(defun pi--preview-prune (session)
  "Close unselected previews for SESSION, retaining their note locations."
  (dolist (buffer (pi--in-transcript session (copy-sequence pi--pair-preview-buffers)))
    (when (buffer-live-p buffer)
      (with-current-buffer buffer
        (when (eq pi--preview-owner session)
          (let ((windows (get-buffer-window-list buffer nil t))
                (preview (pi--in-transcript session pi--pair-preview)))
            (cond
             ((or (buffer-modified-p) (get-buffer-process buffer)
                  (seq-some (lambda (note) (not (eq session (overlay-get note 'pi-session)))) pi--notes)
                  (seq-some (lambda (window)
                              (not (and preview (eq window (pi--note-preview-window preview))
                                        (eq (window-parameter window 'pi-note-preview) preview)))) windows))
              (pi--preview-keep))
             ((null windows)
              (dolist (note (copy-sequence pi--notes)) (pi--note-delete note t))
              (pi--preview-keep)
              (kill-buffer buffer)))))))))

(defun pi--preview-show (session buffer position window &optional created)
  "Preview BUFFER at POSITION in WINDOW for SESSION, without recording history.
CREATED means this source window was split solely for the preview."
  (let ((preview (pi--in-transcript session pi--pair-preview)))
    (unless (and preview (eq window (pi--note-preview-window preview))
                 (eq (window-parameter window 'pi-note-preview) preview)
                 (eq (window-buffer window) (pi--note-preview-shown preview)))
      (pi--preview-release session)
      (setq preview (pi--make-note-preview :window window))
      (unless created (pi--preview-remember preview))
      (pi--in-transcript session (setq pi--pair-preview preview)))
    (setf (pi--note-preview-shown preview) buffer)
    (set-window-parameter window 'pi-note-preview preview)
    (unless (eq (window-buffer window) buffer)
      (let ((previous (window-prev-buffers window)) (next (window-next-buffers window)))
        (set-window-buffer window buffer)
        (set-window-prev-buffers window previous)
        (set-window-next-buffers window next)))
    (set-window-point window position)
    (pi--preview-prune session)))

(defvar pi--note-active nil "Annotation owning the current note controls.")

(defvar pi--note-closed nil "Non-nil when only C-g to reopen remains active.")

(defvar pi--note-window nil "Window displaying the current note.")

(defvar pi--note-popup nil "Private buffer shown in a child frame or source-local pane.")

(defvar pi--note-echo nil "Our last echo-area note, if any.")

(defvar pi--note-timer nil "Pending note display timer.")

(defvar pi--note-pending nil "Overlay captured by the pending timer.")

(defvar pi--note-map-exit nil "Function removing the note's transient map.")

(defvar pi--note-explicit nil "Non-nil for a note selected with n/p.")

(defvar-keymap pi-note-map
  :doc "Temporary controls while an annotation note is visible."
  "r" #'pi-note-reply
  "c" #'pi-note-check
  "x" #'pi-note-toggle-done
  "d" #'pi-note-dismiss
  "l" #'pi-note-list
  "C-g" #'pi-note-close)

(defvar-keymap pi-note-closed-map
  :doc "Only C-g is intercepted while the current note is closed."
  "C-g" #'pi-note-close)

(defun pi--note-current ()
  "Return the note at point: in the source, its note pane, or the locations list."
  (cond
   ((derived-mode-p 'pi-locations-mode)
    (let ((note (get-text-property (point) 'pi-location)))
      (and (overlayp note) note)))
   ((and (eq (current-buffer) pi--note-popup)
         (overlayp pi--note-active) (window-live-p pi--note-window)
         (eq (window-buffer pi--note-window) (overlay-buffer pi--note-active)))
    (with-selected-window pi--note-window (pi--note-current)))
   (t
    (when (and (eq (current-buffer) (window-buffer (selected-window)))
             (not (active-minibuffer-window))
             (not (memq (bound-and-true-p evil-state) '(insert replace))))
    (let ((notes (seq-filter
                  (lambda (o)
                    (and (overlay-buffer o)
                         ;; Done notes open only from the list, not by moving through the code.
                         (or (not (overlay-get o 'pi-done)) (eq o pi--note-active))
                         (<= (point-min) (overlay-start o) (point) (overlay-end o) (point-max))
                         ;; Include zero-width notes and EOF on a non-newline last line.
                         (or (< (point) (overlay-end o))
                             (= (overlay-start o) (overlay-end o))
                             (and (= (point) (point-max)) (not (bolp))))))
                  pi--notes)))
      ;; Explicit navigation can select an outer note sharing an inner's start.
      (if (and pi--note-explicit (memq pi--note-active notes)
               (= (point) (overlay-start pi--note-active)))
          pi--note-active
        (setq pi--note-explicit nil)
        (car (sort notes (lambda (a b)
                           (< (- (overlay-end a) (overlay-start a))
                              (- (overlay-end b) (overlay-start b))))))))))))

(defun pi--note-hide ()
  "Cancel pending display and remove our popup, echo and transient keys."
  (when pi--note-timer (cancel-timer pi--note-timer))
  (setq pi--note-timer nil pi--note-pending nil)
  (let ((popup pi--note-popup)
        (buffer (and pi--note-active (overlay-buffer pi--note-active)))
        (origin pi--note-window)
        (exit pi--note-map-exit))
    (setq pi--note-popup nil pi--note-map-exit nil
          pi--note-active nil pi--note-window nil pi--note-explicit nil
          pi--note-closed nil)
    (when exit (funcall exit))
    (cond ((overlayp popup) (delete-overlay popup))
          ((and (consp popup) (overlayp (car popup)))
           (mapc #'delete-overlay popup))
          ((bufferp popup)
           (when (buffer-live-p popup)
             (let* ((window (get-buffer-window popup t))
                    (selected (eq window (selected-window))))
               (when (and (window-live-p window) (window-parent window)) (delete-window window))
               (if (fboundp 'posframe-delete) (posframe-delete popup) (kill-buffer popup))
               (when (and selected (window-live-p origin)) (select-window origin)))))
          ((and popup (buffer-live-p buffer))
           (with-current-buffer buffer (popup-delete popup)))))
  (when (and pi--note-echo (equal (current-message) pi--note-echo))
    (message nil))
  (setq pi--note-echo nil)
  (remove-hook 'post-command-hook #'pi--note-leave)
  (remove-hook 'window-selection-change-functions #'pi--note-leave)
  (remove-hook 'window-buffer-change-functions #'pi--note-leave))

(defun pi--note-leave (&optional _window)
  "Hide the note once point moves off it in its source or the locations list.
Focus moving to an unrelated window keeps the note visible, so the code can
be read beside the chat; it goes once its code stops being displayed or its
floating frame is gone."
  (when-let ((note (or pi--note-active pi--note-pending)))
    (let ((buffer (window-buffer (selected-window))))
      (when (or (and (bufferp pi--note-popup)
                     (not (get-buffer-window pi--note-popup t)))
                (not (get-buffer-window (overlay-buffer note) t))
                (and (or (eq buffer (overlay-buffer note))
                         (eq buffer pi--note-popup)
                         (with-current-buffer buffer
                           (derived-mode-p 'pi-locations-mode)))
                     (not (with-current-buffer buffer
                            (eq note (pi--note-current))))))
        (pi--note-hide)))))

(defun pi--note-watch ()
  "Watch for leaving the source, including moves into unannotated buffers."
  (add-hook 'post-command-hook #'pi--note-leave)
  (add-hook 'window-selection-change-functions #'pi--note-leave)
  (add-hook 'window-buffer-change-functions #'pi--note-leave))

(define-derived-mode pi-note-view-mode special-mode "Pi note"
  "Read a note in a source-local pane.  Its keys are named in the notes list."
  (setq pi--context-title "Pi note · "
        pi--context-controls "")
  (add-hook 'window-size-change-functions #'pi--fit-context nil t))

(define-key pi-note-view-mode-map (kbd "<escape>") #'pi-note-close)

(add-hook 'pi-note-view-mode-hook #'pi--context-mode-setup 90)

(defun pi--note-buffer (text)
  "Create a read-only TEXT view using the reply composer's presentation."
  (let* ((note pi--note-active)
         (session (and (overlayp note) (overlay-get note 'pi-session)))
         (label (when (and (overlayp note) (overlay-buffer note))
                  (with-current-buffer (overlay-buffer note)
                    (format "%s:%d–%d" (file-name-nondirectory (or buffer-file-name (buffer-name)))
                            (line-number-at-pos (overlay-start note))
                            (line-number-at-pos (max (overlay-start note) (1- (overlay-end note)))))))))
    (with-current-buffer (generate-new-buffer " *pi-note*")
      (pi-note-view-mode)
      (setq pi--session session pi--context-label label)
      (let ((inhibit-read-only t))
        (insert (propertize text 'face 'pi-note-popup)))
      (goto-char (point-min))
      (set-buffer-modified-p nil)
      (current-buffer))))

(defun pi--note-frame (text anchor width)
  "Show TEXT in a child frame at ANCHOR if the complete styled note fits."
  (when (and (require 'posframe nil t) (posframe-workable-p))
    (let ((buffer (pi--note-buffer text))
          (height (min 15 (window-total-height)))
          (posframe-mouse-banish-function #'ignore)
          shown)
      (unwind-protect
          (let* ((corner nil)
                 (frame (posframe-show
                         buffer :position anchor
                         ;; Remember the anchor's parent-frame pixel corner so the
                         ;; fitted frame can be lifted above its line afterwards.
                         :poshandler (lambda (info)
                                       (setq corner (posframe-poshandler-point-top-left-corner info))
                                       corner)
                         :width width :max-height height :lines-truncate nil
                         :respect-header-line t :respect-mode-line t
                         :background-color (face-background 'default nil t)
                         :foreground-color (face-foreground 'default nil t)))
                 (window (frame-root-window frame)))
            ;; Posframe clears margins; fresh-frame fitting also misses the
            ;; header/footer height until the window has been installed.
            (set-window-margins window 1 1)
            (fit-frame-to-buffer frame (max 1 (- height 2)) nil nil nil 'vertically)
            ;; Sit just above the highlight's first line when there is room;
            ;; otherwise stay where posframe put it, over the line itself.
            (when corner
              (let ((above (- (cdr corner) (frame-pixel-height frame))))
                (when (>= above 0)
                  (set-frame-position frame (car corner) above))))
            (when (<= (pi--display-rows window) (window-body-height window))
              (setq shown t)
              buffer))
        (when (and (not shown) (buffer-live-p buffer)) (posframe-delete buffer))))))

(defun pi--note-tip (text anchor)
  "Show a floating TEXT note only when its anchor and full contents fit."
  (when (pos-visible-in-window-p anchor)
    (pi--note-frame text anchor (max 1 (min 74 (- (window-body-width) 2))))))

(defun pi--note-wrap (text width)
  "Return TEXT's lines, hard-wrapping any wider than WIDTH columns."
  (mapcan (lambda (line)
            (if (<= (string-width line) width)
                (list line)
              (with-temp-buffer
                (insert line)
                (let ((fill-column width)
                      (adaptive-fill-mode nil))
                  (fill-region (point-min) (point-max)))
                (split-string (buffer-string) "\n"))))
          (split-string text "\n")))

(defun pi--note-cover (anchor height)
  "Return the HEIGHT on-screen lines to float the note's rows on, top first.
Prefer the lines above ANCHOR's, else the lines after the highlighted range.
Nil when neither side has HEIGHT lines on screen."
  (save-excursion
    (or
     ;; Above the highlight's first line, up to the top of the window.
     (let ((bound (max (point-min) (or (window-start) (point-min))))
           bols)
       (goto-char anchor)
       (forward-line 0)
       (while (and (< (length bols) height) (> (point) bound))
         (forward-line -1)
         (when (>= (point) bound) (push (point) bols)))
       (when (= (length bols) height) bols))
     ;; Below the highlighted range, down to the bottom of the window.
     (let ((bound (or (window-end nil t) (point-max)))
           bols)
       (goto-char (max anchor (if (overlayp pi--note-active)
                                  (overlay-end pi--note-active)
                                anchor)))
       (unless (bolp) (forward-line 1))
       (while (and (< (length bols) height) (< (point) bound) (not (eobp)))
         (push (point) bols)
         (forward-line 1))
       (when (= (length bols) height) (nreverse bols))))))

(defun pi--note-cover-row (bol row width face)
  "Float ROW over BOL's first WIDTH columns; return its overlay.
What lies right of WIDTH columns stays visible, and the replacement is as
wide as the text it covers, so wrapped lines keep their height.  FACE pads
the row when a tab or wide character overshoots the column."
  (save-excursion
    (goto-char bol)
    (let* ((reached (move-to-column width))
           (end (point))
           (row (if (> reached width)
                    (concat row (propertize (make-string (- reached width) ?\s)
                                            'face face))
                  row))
           (overlay (make-overlay bol end)))
      ;; An empty line has nothing to replace; draw the row in front of it.
      (if (= bol end)
          (overlay-put overlay 'before-string row)
        (overlay-put overlay 'display row))
      overlay)))

(defun pi--note-inline (text anchor)
  "Show TEXT as a floating box over the lines beside ANCHOR's.
The terminal fallback: it lives inside the code window itself, covering the
screen lines just above the highlight, or just below the range when the top
of the window or file leaves no room.  The covered lines are replaced by
exactly as many rows, so the code never moves; only when neither side has
room does the box insert itself above the anchor and push the code down.
A solid triangle points from the box toward the highlight.  The box takes
the session's border colour, as above and below the prompt."
  (let* ((session (and (overlayp pi--note-active)
                       (overlay-get pi--note-active 'pi-session)))
         (border (and session (face-foreground (pi--border-face session) nil t)))
         (face (if border
                   (list :background border
                         :foreground (face-background 'default nil t))
                 'pi-note-popup))
         (gutter (ceiling (or (ignore-errors (line-number-display-width 'columns)) 0)))
         ;; Line numbers draw inside the text area; the last column would
         ;; wrap without fringes, as in `pi--border-width'.
         (usable (max 20 (- (window-body-width) gutter 1)))
         (lines (pi--note-wrap text (min 72 (- usable 2))))
         ;; ponytail: clipped at 15 rows with an ellipsis; the whole note is in the notes list's pane.
         (lines (if (nthcdr 15 lines) (append (seq-take lines 14) '("\u2026")) lines))
         ;; A box as wide as its content, not a band across the window.
         (width (min usable (+ 2 (apply #'max (mapcar #'string-width lines)))))
         (rows (mapcar (lambda (line)
                         (propertize
                          (concat " " line
                                  (make-string
                                   (max 0 (- width 1 (string-width line))) ?\s))
                          'face face))
                       lines))
         (cover (pi--note-cover anchor (1+ (length rows))))
         (below (and cover (> (car cover) anchor)))
         (pointer (propertize
                   (if below " ◢◣" " ◥◤")
                   'face (list :foreground (or border (face-background 'pi-note-popup nil t))
                               :background (face-background 'default nil t))))
         (rows (if below (cons pointer rows) (append rows (list pointer)))))
    (if cover
        ;; The pointer covers only its own columns, leaving the code beside it visible.
        (cl-mapcar (lambda (bol row)
                     (pi--note-cover-row bol row (string-width row)
                                         (get-text-property 0 'face row)))
                   cover rows)
      ;; No screen room on either side: insert above, pushing the code down.
      (let ((overlay (make-overlay anchor anchor)))
        (overlay-put overlay 'before-string
                     (concat (string-join rows "\n") "\n"))
        (list overlay)))))

(defun pi--note-show (overlay &optional explicit)
  "Show OVERLAY's note above its code, EXPLICIT overriding overlap at its start.
The pane below the source is the locations list, never a note: without a
child frame the note becomes an inline block above the highlight, and the
echo area is the last resort when the code is not visible."
  (pi--note-hide)
  (setq pi--note-active overlay pi--note-window (selected-window)
        pi--note-explicit explicit)
  (let* ((text (pi--note-plain
                (concat (when-let ((warning (overlay-get overlay 'pi-warning)))
                          (unless (string-empty-p warning) (concat warning "\n\n")))
                        (overlay-get overlay 'pi-note))))
         (buffer (overlay-buffer overlay))
         (source (if (eq (window-buffer) buffer) (selected-window)
                   (get-buffer-window buffer)))
         (anchor (with-current-buffer buffer
                   (save-excursion (goto-char (overlay-start overlay))
                                   (line-beginning-position)))))
    (setq pi--note-popup
          (when (window-live-p source)
            (with-selected-window source
              ;; Only the note: its keys are named once, in the notes list below.
              (or (condition-case nil (pi--note-tip text anchor) (error nil))
                  (condition-case nil (pi--note-inline text anchor) (error nil))))))
    (unless pi--note-popup
      (setq pi--note-echo
            (concat (propertize "Pi note" 'face '(bold pi-note-popup))
                    "\n\n" text))
      (let ((message-log-max nil)) (message "%s" pi--note-echo))))
  (if (eq (window-buffer pi--note-window) (overlay-buffer overlay))
      (pi--note-bind-keys overlay pi-note-map)
    ;; Shown from the locations pane, whose own keymap carries the controls.
    (pi--note-watch)))

(defun pi--note-bind-keys (overlay map)
  "Keep MAP active only while OVERLAY is current in its source window."
  (setq pi--note-map-exit
        (set-transient-map map
                           (lambda () (and (or (eq (selected-window) pi--note-window)
                                               (eq (window-buffer (selected-window)) pi--note-popup))
                                           (eq overlay (pi--note-current))))
                           (lambda ()
                             (setq pi--note-map-exit nil)
                             ;; Keys lapse on leaving, but the note may stay.
                             (pi--note-leave))))
  (pi--note-watch))

(defun pi--note-schedule (&rest _)
  "Debounce the current buffer's note display, capturing its overlay and window."
  (when (eq (current-buffer) (window-buffer (selected-window)))
    (pi--note-leave)
    (when pi--note-timer (cancel-timer pi--note-timer))
    (setq pi--note-timer nil pi--note-pending nil)
    (when-let ((overlay (pi--note-current)))
      (if (eq overlay pi--note-active)
          ;; Back in the source with the note still up: revive lapsed keys.
          (when (and (not pi--note-map-exit) (not pi--note-closed)
                     (eq (window-buffer) (overlay-buffer overlay)))
            (setq pi--note-window (selected-window))
            (pi--note-bind-keys overlay pi-note-map))
        (let ((window (selected-window)) timer)
          (setq timer
                (run-with-idle-timer
                 0.2 nil
                 (lambda ()
                   (when (eq timer pi--note-timer)
                     (if (and (window-live-p window) (eq window (selected-window))
                              (eq (window-buffer window) (overlay-buffer overlay))
                              (with-current-buffer (window-buffer window)
                                (eq overlay (pi--note-current))))
                         (with-current-buffer (window-buffer window)
                           (pi--note-show overlay))
                       (pi--note-hide))))))
          (setq pi--note-timer timer pi--note-pending overlay pi--note-window window)
          (pi--note-watch))))))

(defun pi--note-delete (overlay &optional retain)
  "Remove OVERLAY's display, leaving other connections untouched.
RETAIN keeps its saved location for reopening or replacement, without closing
the list.  Otherwise dismiss the note entirely."
  (when retain (pi--note-save-location overlay))
  (when (memq overlay (list pi--note-active pi--note-pending)) (pi--note-hide))
  (unless retain
    (remhash (overlay-get overlay 'pi-id)
             (pi-pair-annotations (overlay-get overlay 'pi-session))))
  (when-let ((buffer (overlay-buffer overlay)))
    (with-current-buffer buffer
      (setq pi--notes (delq overlay pi--notes))
      (delete-overlay overlay)
      (unless pi--notes
        (remove-hook 'post-command-hook #'pi--note-schedule t)
        (remove-hook 'after-change-functions #'pi--note-changed t)
        (remove-hook 'kill-buffer-hook #'pi--notes-cleanup t)
        (remove-hook 'change-major-mode-hook #'pi--notes-cleanup t)
        (remove-hook 'evil-insert-state-entry-hook #'pi--note-hide t)
        (remove-hook 'evil-replace-state-entry-hook #'pi--note-hide t)
        (remove-hook 'evil-normal-state-entry-hook #'pi--note-schedule t))
      (pi--note-schedule)))
  (unless retain (pi--locations-refresh (overlay-get overlay 'pi-session))))

(defun pi--notes-cleanup ()
  "Discard this buffer's display state before killing it or changing modes."
  (mapc #'pi--note-delete (copy-sequence pi--notes)))

(defun pi--note-changed (&rest _)
  "Refresh a note after source edits have moved its range."
  (when (and (not pi--note-closed)
             (eq (current-buffer) (and pi--note-active (overlay-buffer pi--note-active))))
    (pi--note-hide))
  (pi--note-schedule))

(defun pi-note-close ()
  "Toggle the current note closed/open without dismissing its annotation."
  (interactive)
  (let ((overlay (or (pi--note-current) (user-error "No note here")))
        (explicit pi--note-explicit))
    (if pi--note-closed
        (pi--note-show overlay explicit)
      (pi--note-hide)
      (setq pi--note-active overlay pi--note-window (selected-window)
            pi--note-explicit explicit pi--note-closed t)
      (pi--note-bind-keys overlay pi-note-closed-map))))

(defun pi--note-group (note)
  "Return the number of the request that left NOTE; 0 for notes without one."
  (or (overlay-get note 'pi-group) 0))

(defun pi--notes-sorted (session &optional group)
  "Return SESSION's notes by request, then file and line.
Notes in closed preview files count.  GROUP limits them to one request's."
  (let ((notes (hash-table-values (pi-pair-annotations session))))
    (mapc #'pi--note-save-location notes)
    (sort (if group (seq-filter (lambda (note) (= (pi--note-group note) group)) notes) notes)
          (lambda (a b)
            (let* ((ga (pi--note-group a)) (gb (pi--note-group b))
                   (a (overlay-get a 'pi-location)) (b (overlay-get b 'pi-location))
                   (fa (alist-get 'path a)) (fb (alist-get 'path b)))
              (cond ((/= ga gb) (< ga gb))
                    ((equal fa fb)
                     (if (= (alist-get 'start_line a) (alist-get 'start_line b))
                         (< (alist-get 'end_line a) (alist-get 'end_line b))
                       (< (alist-get 'start_line a) (alist-get 'start_line b))))
                    (t (string< fa fb))))))))

(defun pi--notes-groups (session)
  "Return SESSION's requests as (GROUP PROMPT NOTES), oldest first."
  (let (groups)
    (dolist (note (pi--notes-sorted session))
      (if (eql (pi--note-group note) (caar groups))
          (push note (nth 2 (car groups)))
        (push (list (pi--note-group note) (or (overlay-get note 'pi-prompt) "Notes") (list note)) groups)))
    (nreverse (mapcar (lambda (group) (list (nth 0 group) (nth 1 group) (nreverse (nth 2 group)))) groups))))

(defun pi--notes-latest (session)
  "Return the first note of SESSION's latest request, or nil."
  (when-let ((notes (pi--notes-sorted session)))
    (car (pi--notes-sorted session (apply #'max (mapcar #'pi--note-group notes))))))

(defun pi--note-visit (note)
  "Show NOTE's buffer in the selected window, point at its start, then its note."
  (pi--note-hide)
  (pi--note-open note)
  (pi--preview-show (overlay-get note 'pi-session) (overlay-buffer note) (overlay-start note) (selected-window))
  (set-buffer (overlay-buffer note))
  (widen)
  (goto-char (overlay-start note))
  ;; Let the old transient map finish before installing the next one;
  ;; otherwise repeated n/p can need a second keypress.
  (let ((window (selected-window)))
    (run-at-time
     0 nil
     (lambda ()
       (when (and (window-live-p window) (eq (selected-window) window)
                  (eq (window-buffer window) (overlay-buffer note)))
         ;; Refresh window geometry before testing the new anchor's visibility.
         (redisplay t)
         (when (pi--note-current) (pi--note-show note t)))))))

(defun pi-note-dismiss ()
  "Dismiss this note from the current plan, then visit the next one."
  (interactive)
  (let* ((current (or (pi--note-current) (user-error "No note here")))
         (notes (pi--notes-sorted (overlay-get current 'pi-session)))
         (next (or (cadr (memq current notes)) (car notes))))
    (pi-pair--act-on-note current "dismiss")
    (unless (eq next current) (pi--note-visit next))))

;; ── Locations pane ───────────────────────────────────────
;; Two screens, like Pair's menus: the requests that left notes, oldest first,
;; and one request's notes.  RET goes into a request, ← back to the list.

(defconst pi--locations-controls
  (pi--keys-hint '(("n/p" . "preview") ("RET" . "keep/open") ("r" . "reply") ("c" . "check") ("C" . "Check request")
                   ("x" . "done") ("d" . "dismiss") ("←" . "requests") ("Esc" . "close"))))

(defconst pi--locations-requests-controls
  (pi--keys-hint '(("n/p" . "move") ("RET" . "open") ("c" . "check") ("Esc" . "close"))))

(defvar-keymap pi-locations-mode-map
  :doc "Keys for the annotation locations pane."
  "n" #'pi-locations-next
  "j" #'pi-locations-next
  "C-n" #'pi-locations-next
  "<down>" #'pi-locations-next
  "p" #'pi-locations-previous
  "k" #'pi-locations-previous
  "C-p" #'pi-locations-previous
  "<up>" #'pi-locations-previous
  "RET" #'pi-locations-visit
  "<right>" #'pi-locations-visit
  "l" #'pi-locations-visit
  "<left>" #'pi-locations-back
  "h" #'pi-locations-back
  "r" #'pi-locations-reply
  "c" #'pi-locations-check
  "C" #'pi-locations-check-request
  "x" #'pi-locations-toggle-done
  "d" #'pi-locations-dismiss
  "<escape>" #'pi-locations-quit)

(define-derived-mode pi-locations-mode special-mode "Pi locations"
  "Pi's notes: the requests that left them, or one request's notes.
The window above follows the selected note.
\\{pi-locations-mode-map}"
  (setq-local truncate-lines t
              pi--context-title "Pi notes · "
              pi--context-controls pi--locations-controls
              header-line-format '(:eval (pi--context-border))
              mode-line-format '(:eval (pi--context-border t))
              left-margin-width 1
              right-margin-width 1)
  (dolist (face '(header-line mode-line mode-line-active mode-line-inactive))
    (face-remap-set-base face 'default))
  (display-line-numbers-mode -1)
  ;; Our own selection overlay: themes and Solaire remap `hl-line', so that
  ;; face cannot reliably show the code-highlight blue here.
  (add-hook 'post-command-hook #'pi--locations-follow nil t)
  (add-hook 'window-size-change-functions #'pi--fit-context nil t))

(defvar-local pi--locations-selection nil
  "Overlay painting the selected row with the code-highlight colour.")

(defvar-local pi--locations-group nil
  "The request whose notes this pane lists, or nil for the list of requests.")

(defun pi--locations-mark ()
  "Keep the selected row painted with the same blue as highlighted code."
  (unless (overlayp pi--locations-selection)
    (setq pi--locations-selection (make-overlay (point) (point)))
    (overlay-put pi--locations-selection 'face 'pi-code-highlight))
  (move-overlay pi--locations-selection (line-beginning-position)
                (min (point-max) (1+ (line-end-position)))
                (current-buffer)))

(defun pi--locations-follow ()
  "Preview a newly selected row, including ordinary cursor and mouse movement."
  (pi--locations-mark)
  (when-let ((note (pi--note-current)))
    (unless (eq note pi--note-active)
      (condition-case err (pi--locations-sync)
        (error (message "Cannot preview note: %s" (error-message-string err)))))))

(with-eval-after-load 'evil
  (when (fboundp 'evil-set-initial-state)
    (evil-set-initial-state 'pi-note-view-mode 'emacs)
    (evil-set-initial-state 'pi-locations-mode 'emacs)))

(defun pi--locations-buffer (session)
  "Return SESSION's live locations pane buffer, or nil."
  (seq-find (lambda (buffer)
              (with-current-buffer buffer
                (and (derived-mode-p 'pi-locations-mode) (eq pi--session session))))
            (buffer-list)))

(defun pi--locations-row (note)
  "Return NOTE's row: done mark, file, saved range and its note's first line."
  (let* ((location (overlay-get note 'pi-location))
         (start (alist-get 'start_line location)) (end (alist-get 'end_line location))
         (row (concat (if (overlay-get note 'pi-done) "✓ " "  ")
                      (file-name-nondirectory (alist-get 'path location)) " "
                      (propertize (if (> end start) (format "%d–%d" start end)
                                    (number-to-string start)) 'face 'pi-hint)
                      "  " (car (split-string (overlay-get note 'pi-note) "\n")) "\n")))
    (when (overlay-get note 'pi-done) (add-face-text-property 0 (length row) 'shadow t row))
    (propertize row 'pi-row note 'pi-location note 'help-echo (alist-get 'path location))))

(defun pi--locations-request-row (group prompt notes)
  "Return the row for request GROUP called PROMPT, which left NOTES."
  (let* ((done (seq-count (lambda (note) (overlay-get note 'pi-done)) notes))
         (row (concat "  " (format "\"%s\"" prompt) "  "
                      (propertize (format "%d note%s%s" (length notes) (if (cdr notes) "s" "")
                                          (cond ((zerop done) "")
                                                ((= done (length notes)) " · done")
                                                (t (format " · %d done" done))))
                                  'face 'pi-hint)
                      "\n")))
    (when (= done (length notes)) (add-face-text-property 0 (length row) 'shadow t row))
    (propertize row 'pi-row group 'pi-group group)))

(defun pi--locations-render (session)
  "Fill the current pane buffer with SESSION's requests, or one request's notes."
  (let ((inhibit-read-only t))
    (erase-buffer)
    (if-let ((group pi--locations-group))
        (let ((notes (pi--notes-sorted session group)))
          (mapc (lambda (note) (insert (pi--locations-row note))) notes)
          (setq pi--context-controls pi--locations-controls
                pi--context-label (format "\"%s\" · %d note%s"
                                          (or (and notes (overlay-get (car notes) 'pi-prompt)) "Notes")
                                          (length notes) (if (cdr notes) "s" ""))))
      (let ((groups (pi--notes-groups session)))
        (pcase-dolist (`(,group ,prompt ,notes) groups)
          (insert (pi--locations-request-row group prompt notes)))
        (setq pi--context-controls pi--locations-requests-controls
              pi--context-label (format "%d request%s" (length groups) (if (cdr groups) "s" "")))))
    (set-buffer-modified-p nil)
    (goto-char (point-min))))

(defun pi--locations-select (&optional row)
  "Put point on ROW (a note, or a request's group), or the first row; return it."
  (goto-char (or (and row (text-property-any (point-min) (point-max) 'pi-row row))
                 (text-property-not-all (point-min) (point-max) 'pi-row nil)
                 (point-min)))
  (when-let ((window (get-buffer-window (current-buffer))))
    (set-window-point window (point)))
  (pi--locations-mark)
  (get-text-property (point) 'pi-row))

(defun pi--locations-open (session &optional note)
  "Show SESSION's notes below the selected window; return the pane's window.
The pane lists NOTE's request with NOTE selected, by default the latest
request's first note.  The pane never takes focus itself."
  (let* ((note (or note (pi--notes-latest session)))
         (existing (pi--locations-buffer session))
         (buffer (or existing
                     (with-current-buffer (generate-new-buffer "*pi locations*")
                       (pi-locations-mode)
                       (setq pi--session session)
                       (current-buffer)))))
    (condition-case err
        (progn
          (with-current-buffer buffer
            (setq pi--locations-group (and note (pi--note-group note)))
            (pi--locations-render session)
            (pi--locations-select note))
          (let ((window (or (get-buffer-window buffer)
                            ;; New notes must not reopen a list whose pane is showing a reply.
                            (seq-find (lambda (window)
                                        (let ((restore (window-parameter window 'quit-restore)))
                                          (and (eq (nth 3 restore) (window-buffer window))
                                               (eq (car-safe (cadr restore)) buffer))))
                                      (window-list))
                            (pi--context-window buffer))))
            (pi--fit-context window)
            window))
      (error
       (unless existing (kill-buffer buffer))
       (signal (car err) (cdr err))))))

(defun pi--locations-refresh (session)
  "Redraw SESSION's locations, releasing its previews once no notes remain.
A request whose notes are all gone leaves its list for the list of requests."
  (let ((buffer (pi--locations-buffer session)))
    (if (null (pi--notes-sorted session))
        (progn
          (when buffer
            (dolist (window (get-buffer-window-list buffer nil t))
              (when (window-parent window) (delete-window window)))
            (kill-buffer buffer))
          (pi--preview-release session)
          (pi--preview-prune session))
      (when buffer
        (with-current-buffer buffer
          (let ((line (line-number-at-pos)) (selected (get-text-property (point) 'pi-row)) back)
            (when (and pi--locations-group (null (pi--notes-sorted session pi--locations-group)))
              (setq selected pi--locations-group pi--locations-group nil back t))
            (pi--locations-render session)
            (if-let ((row (and selected (text-property-any (point-min) (point-max) 'pi-row selected))))
                (goto-char row)
              (forward-line (1- line)))
            (pi--locations-select (or (get-text-property (point) 'pi-row)
                                      (save-excursion (pi--locations-step -1 t))))
            (when back (pi--fit-context))))))))

(defun pi--locations-step (step &optional quiet)
  "Move to the adjacent row; show its note above unless QUIET.
Return the row's note or request, or nil at the list's edge."
  (let ((row (save-excursion
               (beginning-of-line)
               (let (found)
                 (while (and (not found) (zerop (forward-line step)))
                   (when (get-text-property (point) 'pi-row)
                     (setq found (point))))
                 found))))
    (when row
      (goto-char row)
      (when-let ((window (get-buffer-window (current-buffer))))
        (set-window-point window row))
      (pi--locations-mark)
      (unless quiet (pi--locations-sync))
      (get-text-property row 'pi-row))))

(defun pi--locations-sync ()
  "Show the selected location in the window above, with its note."
  (when-let ((note (pi--note-current))
             (window (window-in-direction 'above)))
    (pi--note-open note)
    (let ((position (overlay-start note)))
      (pi--preview-show (overlay-get note 'pi-session) (overlay-buffer note) position window)
      ;; Scroll only when the location is outside the window, so hops
      ;; between highlights already on screen keep the code still.
      (unless (pos-visible-in-window-p position window)
        (with-selected-window window (recenter 2)))
      ;; Fresh geometry before the popup checks its anchor's visibility.
      (redisplay t)
      (pi--note-show note t))))

(defun pi--locations-screen (group &optional row)
  "List GROUP's notes, or the requests when GROUP is nil.
Select ROW and preview its note."
  (pi--note-hide)
  (setq pi--locations-group group)
  (pi--locations-render pi--session)
  (pi--locations-select row)
  (pi--fit-context)
  (pi--locations-sync))

(defun pi-locations-next ()
  "Select the next location; the window above follows."
  (interactive)
  (pi--locations-step 1))

(defun pi-locations-previous ()
  "Select the previous location; the window above follows."
  (interactive)
  (pi--locations-step -1))

(defun pi-locations-visit ()
  "Open the selected request's notes, or keep the selected note's file.
On a note, go to its code in the window above."
  (interactive)
  (if-let ((group (get-text-property (point) 'pi-group)))
      (pi--locations-screen group)
    (let* ((note (or (pi--note-current) (user-error "No location here")))
           (session (overlay-get note 'pi-session)))
      (pi--locations-sync)
      (when-let ((preview (pi--in-transcript session pi--pair-preview)))
        (with-current-buffer (overlay-buffer note) (pi--preview-keep))
        (pi--preview-remember preview)
        (select-window (pi--note-preview-window preview))))))

(defun pi-locations-back ()
  "From a request's notes, go back to the list of requests."
  (interactive)
  (when-let ((group pi--locations-group))
    (pi--locations-screen nil group)))

(defun pi-locations-quit ()
  "Close this session's note display and highlights, keeping its stored notes."
  (interactive)
  (let ((session (pi--current-session)))
    (pi-clear-highlight session)
    (pi--clear-annotations session '((all . t)))))

(defun pi-locations-reply ()
  "Open a reply composer for the selected annotation."
  (interactive)
  (let ((note (or (pi--note-current) (user-error "No location here"))))
    (pi-locations-visit)
    (pi--note-hide)
    (pi--reply-to-note note)))

(defun pi-locations-check-request (&optional group)
  "Check saved changes against the open guidance of request GROUP.
GROUP defaults to this pane's request."
  (interactive)
  (let* ((group (or group pi--locations-group (get-text-property (point) 'pi-group)
                    (user-error "No request here")))
         (note (or (car (pi--notes-sorted pi--session group)) (user-error "This request has no notes"))))
    (pi-pair--note-action pi--session `((phase . "check_prompt") (plan . ,(or (overlay-get note 'pi-plan) :json-null))
                                        (note . ,(overlay-get note 'pi-id))))))

(defun pi-locations-check ()
  "Check saved changes: the selected request's open guidance, or the selected note."
  (interactive)
  (if-let ((group (get-text-property (point) 'pi-group)))
      (pi-locations-check-request group)
    (pi-note-check)))

(defun pi-locations-toggle-done ()
  "Mark the selected note done, or not done; the list keeps it."
  (interactive)
  (let ((buffer (current-buffer)))
    (pi-note-toggle-done)
    (when (buffer-live-p buffer)
      (with-current-buffer buffer
        (when (pi--note-current) (pi--locations-sync))))))

(defun pi-locations-dismiss ()
  "Dismiss the selected annotation; keep the list while others remain."
  (interactive)
  (let ((note (or (pi--note-current) (user-error "No location here")))
        (buffer (current-buffer)))
    (pi-pair--act-on-note note "dismiss")
    ;; Dismissing the last note closed the pane and killed this buffer.
    (when (buffer-live-p buffer)
      (with-current-buffer buffer
        (when (pi--note-current) (pi--locations-sync))))))

(defun pi-note-list ()
  "List this connection's notes below the window.
The list is this note's request, or the latest request.  Moving the
selection shows each location, and its note, in the window above; ← goes
back to every request that left notes."
  (interactive)
  (let* ((current (pi--note-current))
         (session (if current (overlay-get current 'pi-session) (pi--current-session))))
    (unless (pi--notes-sorted session)
      (user-error "No annotations in this connection"))
    (pi--note-hide)
    (select-window (pi--locations-open session current))
    (pi--locations-sync)))

(declare-function pi--pair-control "pi-pair" (command))
(declare-function pi--pair-active-p "pi-pair" (session))

(defun pi-notes-toggle ()
  "Open the notes list, or close it while it is open.
Closing keeps the stored notes.  Opening brings them back from Pair when Emacs
no longer shows them, and is an empty list when Pair is not active."
  (interactive)
  (let* ((session (pi--read-session))
         (window (when-let ((buffer (pi--locations-buffer session))) (get-buffer-window buffer t))))
    (cond
     (window (pi-clear-highlight session) (pi--clear-annotations session '((all . t))))
     ((pi--notes-sorted session) (select-window (pi--locations-open session)) (pi--locations-sync))
     ((pi--pair-active-p session)
      (with-current-buffer (pi-session-transcript session) (pi--pair-control "/pair --control show-notes")))
     (t (select-window (pi--locations-open session))))))

(defun pi-note-reply ()
  "Open a composer for this note and its moving range; do not send anything."
  (interactive)
  (let ((overlay (or (pi--note-current) (user-error "No note here"))))
    (pi--note-hide)
    (pi--reply-to-note overlay)))

(defvar-local pi--context-note nil
  "Reply context as (PATH START-MARKER END-MARKER), owned by Pair.")

(defun pi--note-context (session path start end)
  "Capture the live source between START and END for SESSION, including unsaved text."
  (unless (and (marker-buffer start) (eq (marker-buffer start) (marker-buffer end)))
    (user-error "The note's source buffer was closed; cancel or reopen this reply"))
  (with-current-buffer (marker-buffer start)
    (save-restriction
      (widen)
      (let ((file (file-truename buffer-file-name))
            (target (concat (file-name-as-directory (pi-session-directory session)) path)))
        (unless (and (pi--safe-relative-path-p path)
                     (file-in-directory-p file (pi-session-directory session))
                     (or (equal file (file-truename target)) (file-equal-p file target)))
          (user-error "The note's source file changed or is outside this project"))
        `((path . ,path) (start_line . ,(line-number-at-pos start))
          (end_line . ,(line-number-at-pos (max start (1- end))))
          (text . ,(buffer-substring-no-properties start end))
          (unsaved . ,(if (buffer-modified-p) t :json-false)))))))

(defun pi--reply-to-note (annotation)
  "Compose a reply to ANNOTATION, reusing its visible locations pane.
Recapture the live source at send."
  (let* ((session (overlay-get annotation 'pi-session))
         (window (when-let ((locations (pi--locations-buffer session)))
                   (get-buffer-window locations)))
         (id (overlay-get annotation 'pi-id))
         (plan (or (overlay-get annotation 'pi-plan) :json-null))
         (prepared (pi-pair--act-on-note annotation "prepare"))
         (begin (overlay-start annotation))
         (end (overlay-end annotation))
         (note (list (alist-get 'path (overlay-get annotation 'pi-location))
                     (copy-marker begin) (copy-marker end t)))
         (label (format "%s lines %d-%d"
                        (car note)
                        (line-number-at-pos begin t)
                        (line-number-at-pos (max begin (1- end)) t)))
         buffer)
    (unwind-protect
        (progn
          (setq buffer (pi--compose-context
                        session label "" begin end window))
          (with-current-buffer buffer
            (setq pi--context-note note pi--context-title "Reply to note · "
                  pi--context-send-function
                  (lambda (text)
                    (when (string-empty-p text) (user-error "Write a reply before sending"))
                    (pi-pair--note-action session
                                          `((phase . "submit") (plan . ,plan) (note . ,id)
                                            (token . ,(alist-get 'token prepared)) (text . ,text)
                                            (context . ,(apply #'pi--note-context session note))))))
            (add-hook 'kill-buffer-hook
                      (lambda () (mapc (lambda (marker) (set-marker marker nil)) (cdr note))) nil t)))
      (unless buffer
        (mapc (lambda (marker) (set-marker marker nil)) (cdr note))))))

(defun pi-pair--note-plan-p (plan)
  "Return non-nil for a v2 PLAN identity, including work without a plan."
  (or (eq plan :json-null)
      (and (stringp plan) (string-match-p "\\`[a-z0-9]+\\(?:-[a-z0-9]+\\)*\\'" plan))))

(defun pi-pair--upsert-note (session args)
  "Validate v2 note ARGS and update its overlay in SESSION without moving focus."
  (pi--adapter-fields args '(plan note))
  (let* ((plan (alist-get 'plan args)) (note (alist-get 'note args))
         (id (alist-get 'id note)) (kind (alist-get 'kind note)))
    (pi--adapter-fields note (if (assq 'task note) '(id kind path start_line end_line text group prompt done task)
                              '(id kind path start_line end_line text group prompt done)))
    (unless (and (pi-pair--note-plan-p plan) (stringp id) (< 0 (length id) 257)
                 (member kind '("guidance" "explain" "change"))
                 (natnump (alist-get 'group note))
                 (stringp (alist-get 'prompt note)) (< 0 (length (string-trim (alist-get 'prompt note)))) (<= (length (alist-get 'prompt note)) 256)
                 (memq (alist-get 'done note) '(t :json-false))
                 (or (not (assq 'task note)) (and (stringp (alist-get 'task note))
                                                (string-match-p "\\`[0-9]+\\'" (alist-get 'task note)))))
      (user-error "Invalid note identity"))
    (let ((start (alist-get 'start_line note)) (end (alist-get 'end_line note)))
      (unless (and (integerp start) (integerp end) (<= 1 start end 9007199254740991))
        (user-error "Invalid note range"))
      (let* ((first (pi--range-location session `((path . ,(alist-get 'path note)) (start_line . 1) (end_line . 1)) t))
             (last (with-current-buffer (car first)
                     (max 1 (line-number-at-pos (max (point-min) (1- (point-max))))))))
        (pi--annotate session `((id . ,id) (kind . "note") (path . ,(alist-get 'path note))
                               (start_line . ,(min start last)) (end_line . ,(min end last))
                               (note . ,(alist-get 'text note))))
        (let ((overlay (gethash id (pi-pair-annotations session)))
              (done (eq (alist-get 'done note) t)))
          (overlay-put overlay 'pi-plan plan)
          (overlay-put overlay 'pi-kind kind)
          (overlay-put overlay 'pi-group (alist-get 'group note))
          (overlay-put overlay 'pi-prompt (alist-get 'prompt note))
          (overlay-put overlay 'pi-done done)
          ;; Dealt with: no longer highlighted in the code, still listed.
          (overlay-put overlay 'face (unless done 'pi-note-highlight))
          (overlay-put overlay 'pi-warning (when (> end last) "This note's location may have moved."))
          (pi--locations-refresh session))))))

(defun pi-pair--note-warning (note text)
  "Show TEXT on NOTE, without changing its explanation or any draft."
  (overlay-put note 'pi-warning text)
  (pi--locations-refresh (overlay-get note 'pi-session))
  (when (and (eq note pi--note-active) (window-live-p pi--note-window))
    (with-selected-window pi--note-window (pi--note-show note t))))

(defun pi-pair--act-on-note (note phase)
  "Perform PHASE on NOTE; a refusal stays inline and affects only this action."
  (condition-case err
      (pi-pair--note-action (overlay-get note 'pi-session)
                            `((phase . ,phase) (plan . ,(or (overlay-get note 'pi-plan) :json-null))
                              (note . ,(overlay-get note 'pi-id))))
    (error (pi-pair--note-warning note (error-message-string err))
           (signal (car err) (cdr err)))))

(defun pi-note-toggle-done ()
  "Mark this note done, or not done: done notes stay listed, unhighlighted."
  (interactive)
  (let ((note (or (pi--note-current) (user-error "No note here"))))
    (pi-pair--act-on-note note (if (overlay-get note 'pi-done) "undone" "done"))))

(defun pi-note-check ()
  "Check saved changes for this guidance note; never save or queue a request."
  (interactive)
  (let ((note (or (pi--note-current) (user-error "No note here"))))
    (unless (equal (overlay-get note 'pi-kind) "guidance") (user-error "This is not a guidance note"))
    (pi-pair--act-on-note note "check")))

(defun pi--range-location (session args &optional preview)
  "Validate ARGS for SESSION; return (BUFFER BEGIN END).
PREVIEW keeps newly opened annotation buffers disposable."
  (let ((path (alist-get 'path args))
        (start (alist-get 'start_line args))
        (end (alist-get 'end_line args)))
    (unless (and (numberp start) (numberp end)
                 (<= 1 start end 9007199254740991)
                 (= start (truncate start)) (= end (truncate end)))
      (user-error "Range must be positive inclusive lines"))
    (unless (pi--safe-relative-path-p path)
      (user-error "Path is not a safe project-relative path"))
    ;; Prefix the directory so a literal ~ path is not expanded.
    (pi--code-location session
                            (concat (file-name-as-directory (pi-session-directory session)) path)
                            (truncate start) (truncate end) preview)))

(defun pi--annotation-location (session args)
  "Validate annotation ARGS for SESSION; return (BUFFER BEGIN END)."
  (let* ((id (alist-get 'id args))
         (note (alist-get 'note args))
         (kind (alist-get 'kind args)))
    (pi--adapter-fields args '(id path start_line end_line note kind))
    (unless (and (stringp id) (not (string-empty-p id))) (user-error "Annotation id is required"))
    ;; JSON Schema's \\S follows ECMAScript whitespace, not buffer syntax tables.
    (unless (and (stringp note)
                 (string-match-p "[^ \t\r\n\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]" note))
      (user-error "Annotation note is required"))
    (unless (equal kind "note") (user-error "Unsupported annotation kind"))
    (pi--range-location session args t)))

(defun pi--annotate (session args &optional location)
  "Display annotation ARGS for SESSION, optionally at prevalidated LOCATION."
  (let ((id (alist-get 'id args))
        (note (alist-get 'note args)))
    (pcase-let ((`(,buffer ,begin ,finish) (or location (pi--annotation-location session args))))
      (let ((overlay (gethash id (pi-pair-annotations session))))
        (if overlay (pi--note-delete overlay t)
          (setq overlay (make-overlay begin finish buffer nil t)))
        (overlay-put overlay 'face 'pi-note-highlight)
        (overlay-put overlay 'priority 90)
        (overlay-put overlay 'pi-note note)
        (overlay-put overlay 'help-echo note)
        (overlay-put overlay 'pi-session session)
        (overlay-put overlay 'pi-id id)
        (overlay-put overlay 'pi-location (copy-tree args))
        (puthash id overlay (pi-pair-annotations session))
        (pi--note-attach overlay (list buffer begin finish))
        (pi--locations-refresh session)))))

(defun pi--present (session args)
  "Install ARGS' annotations and show the first beside the chat.
The cursor moves to the first annotation's row in the locations pane, so its
note shows at once and n/p walks the rest; any input draft is kept."
  (pi--adapter-fields args '(annotations))
  (let ((annotations (alist-get 'annotations args)))
    (unless (and (vectorp annotations) (> (length annotations) 0))
      (user-error "present requires a nonempty annotations array"))
    ;; Validate the entire batch before replacing any existing notes.
    (let ((locations (condition-case err
                         (seq-map (lambda (annotation) (pi--annotation-location session annotation)) annotations)
                       (error (pi--preview-prune session) (signal (car err) (cdr err)))))
          ;; Window/layout helpers can redisplay; reveal the code only with its note ready.
          (inhibit-redisplay t))
      (pi--note-hide)
      (seq-mapn (lambda (annotation location) (pi--annotate session annotation location)) annotations locations)
      (let ((overlay (gethash (alist-get 'id (aref annotations 0)) (pi-pair-annotations session))))
        (pi--open-code session (overlay-buffer overlay) (overlay-start overlay) t)
        ;; Best effort: the pane cannot open when the code window is too small.
        (let ((pane (condition-case nil
                        (when-let ((window (get-buffer-window (overlay-buffer overlay) t)))
                          (with-selected-window window
                            (pi--locations-open session overlay)))
                      (error nil))))
          (message "Pi left %d note%s; n/p moves, RET opens the code"
                   (length annotations) (if (= (length annotations) 1) "" "s"))
          (if (window-live-p pane)
              (progn (select-window pane) (pi--locations-sync))
            ;; Even without a pane/popup, the explanation must be visible (echo fallback).
            (pi--note-show overlay t)))))))

(defun pi--show (session args)
  "Highlight ARGS' ranges for SESSION until Escape or the next show.
Open the first range without taking focus.  A bad range leaves the old
highlights in place."
  (pi--adapter-fields args '(ranges))
  (let ((ranges (alist-get 'ranges args)))
    (unless (and (vectorp ranges) (> (length ranges) 0))
      (user-error "show requires a nonempty ranges array"))
    (pi--note-hide)
    (let ((locations (seq-map (lambda (range)
                                (pi--adapter-fields range '(path start_line end_line))
                                (pi--range-location session range))
                              ranges)))
      (pi--open-code session (nth 0 (car locations)) (nth 1 (car locations)))
      (pi-clear-highlight session)
      (setf (pi-pair-highlights session)
            (mapcar (pcase-lambda (`(,buffer ,begin ,finish))
                      (let ((overlay (make-overlay begin finish buffer)))
                        (overlay-put overlay 'face 'pi-code-highlight)
                        (overlay-put overlay 'priority 100)
                        (overlay-put overlay 'evaporate t)
                        overlay))
                    locations)))))

(defun pi--clear-annotations (session args)
  "Clear adapter annotations for SESSION described by ARGS."
  (let ((table (pi-pair-annotations session))
        (ids (alist-get 'ids args)))
    (if (equal args '((all . t)))
        (progn
          (mapc #'pi--note-delete (hash-table-values table))
          (clrhash table))
      (pi--adapter-fields args '(ids))
      (unless (and (vectorp ids) (> (length ids) 0)
                   (seq-every-p (lambda (id) (and (stringp id) (not (string-empty-p id)))) ids)
                   (= (length ids) (length (delete-dups (append ids nil)))))
        (user-error "Clear ids must be nonempty and unique"))
      (seq-doseq (id ids)
        (when-let ((overlay (gethash id table)))
          (pi--note-delete overlay))))
    (pi--locations-refresh session)))

(provide 'pi-pair-show)
;;; pi-pair-show.el ends here
