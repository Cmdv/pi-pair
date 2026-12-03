;;; pi-review.el --- Read-only vdiff change previews for pi -*- lexical-binding: t; -*-

;; SPDX-License-Identifier: GPL-3.0-or-later

;;; Commentary:
;; Compare full-file snapshots with vdiff's linked panes and refined hunks.
;; Dependencies are bundled; no package installation or runtime download is needed.
;; Only disposable buffers are compared.  This never applies or approves changes.

;;; Code:
(require 'cl-lib)
(require 'subr-x)
(let* ((library (or load-file-name buffer-file-name))
       ;; straight.el may link only *.el into its build directory.  In that
       ;; layout the bundled dependencies remain beside the real source file.
       (directories (delete-dups (list (file-name-directory library)
                                       (file-name-directory (file-truename library)))))
       (load-path (append (mapcar (lambda (directory) (expand-file-name "vendor" directory))
                                  directories)
                          load-path)))
  (require 'vdiff))

(cl-defstruct pi-review--session buffers windows origins vdiff process ready scroll-state)
(defvar-local pi-review--session nil)

(defvar pi-review-mode-map
  (let ((map (make-sparse-keymap)))
    (set-keymap-parent map special-mode-map)
    (define-key map (kbd "<escape>") #'pi-review-quit)
    (define-key map (kbd "] c") #'vdiff-next-hunk)
    (define-key map (kbd "[ c") #'vdiff-previous-hunk)
    (define-key map (kbd "TAB") #'vdiff-next-hunk)
    (define-key map (kbd "<backtab>") #'vdiff-previous-hunk)
    map))

(define-minor-mode pi-review-mode
  "Read-only snapshot review, retaining the source language's syntax colouring."
  :lighter " Pi review"
  :keymap pi-review-mode-map
  (when pi-review-mode
    (setq buffer-read-only t)
    ;; Do not inherit hunk-application or hydra bindings from a user's vdiff map.
    (setq-local minor-mode-overriding-map-alist
                (cons (cons 'vdiff-mode (make-sparse-keymap))
                      (cons (cons 'pi-review-mode pi-review-mode-map)
                            minor-mode-overriding-map-alist)))))

(declare-function evil-emacs-state "evil-states")

(defun pi-review--buffer (file text side &optional header)
  "Build an exact, non-visiting snapshot of FILE and TEXT for SIDE (0 or 1).
HEADER replaces the default header line.  Major-mode hooks and file-local
settings are suppressed, so previews do not start language servers or linters."
  (let ((buffer (generate-new-buffer (if (zerop side) "*pi current*" "*pi proposed*"))))
    (condition-case err
        (with-current-buffer buffer
          (insert text)
          (let ((buffer-file-name file)
                (enable-local-variables nil)
                (enable-local-eval nil))
            (delay-mode-hooks (set-auto-mode)))
          ;; Configure both snapshots before display, without waiting for focus
          ;; hooks.  Narrow split windows and vdiff must not force truncation.
          (setq-local truncate-lines nil
                      truncate-partial-width-windows nil
                      word-wrap t
                      display-line-numbers t
                      cursor-in-non-selected-windows nil
                      vdiff-truncate-lines nil
                      vdiff-auto-refine t
                      vdiff-disable-folding t
                      vdiff-lock-scrolling t)
          (setq header-line-format
                (concat (or header (format "%s: %s — preview only; TAB/S-TAB hunks; Esc closes"
                                           (if (zerop side) "CURRENT" "PROPOSED") file))
                        (cond ((string-empty-p text) " (empty file)")
                              ((not (string-suffix-p "\n" text)) " (no final newline)")
                              (t ""))))
          (pi-review-mode 1)
          ;; Minor modes retain language major modes; select Evil's Emacs state
          ;; locally rather than changing initial-state rules for those languages.
          (when (bound-and-true-p evil-local-mode) (evil-emacs-state))
          (set-buffer-modified-p nil)
          (goto-char (point-min))
          buffer)
      (error (kill-buffer buffer) (signal (car err) (cdr err))))))

(defun pi-review--ready (session)
  "Show SESSION's first changed hunk after vdiff has built its overlays."
  (dolist (window (pi-review--session-windows session))
    (when (and (window-live-p window)
               (memq (window-buffer window) (pi-review--session-buffers session)))
      (with-selected-window window
        (goto-char (point-min))
        (let ((changes (cl-remove-if-not (lambda (ovr) (overlay-get ovr 'vdiff-type))
                                         (overlays-in (point-min) (point-max)))))
          (when changes (goto-char (apply #'min (mapcar #'overlay-start changes)))))
        (recenter 2)
        (font-lock-ensure (window-start) (window-end nil t)))))
  (setf (pi-review--session-scroll-state session) (pi-review--scroll-state session)
        (pi-review--session-ready session) t))

(defun pi-review--scroll-state (session)
  "Capture scroll positions of SESSION's still-owned windows."
  (cl-loop for window in (pi-review--session-windows session)
           for buffer in (pi-review--session-buffers session)
           when (and (window-live-p window) (eq (window-buffer window) buffer))
           collect (list window (window-start window) (window-vscroll window t))))

(defun pi-review--sync-scroll (window &optional _start)
  "Synchronize an owned preview after scrolling, without selecting it.
Use vdiff's line maps, including spacer offsets, but not its selected-window
and pre-command guards: wheel events can scroll a preview while Pi has focus.
The redisplay hook also catches pixel-only trackpad scrolling."
  (let ((session pi-review--session))
    (when (and session (pi-review--session-ready session) vdiff-lock-scrolling
               (memq window (pi-review--session-windows session))
               (not vdiff--in-scroll-hook))
      (let* ((state (pi-review--scroll-state session))
             (previous (pi-review--session-scroll-state session))
             (changed (cl-remove-if (lambda (entry) (equal entry (assq (car entry) previous))) state)))
        (when (and (= (length state) 2) changed)
          (let* ((source (car (or (assq window changed)
                                  (assq (selected-window) changed) (car changed))))
                 (peer (car (remq source (pi-review--session-windows session))))
                 (peer-buffer (window-buffer peer))
                 (vdiff--in-scroll-hook t))
            (with-current-buffer (window-buffer source)
              (let* ((from (vdiff--buffer-p))
                     (to (with-current-buffer peer-buffer (vdiff--buffer-p)))
                     (top (vdiff--translate-line (line-number-at-pos (window-start source)) from to))
                     (pos (vdiff--translate-line (line-number-at-pos (window-point source)) from to)))
                (when (and top pos)
                  (set-window-point peer (vdiff--pos-at-line-beginning (car pos) peer-buffer))
                  (let ((start (vdiff--pos-at-line-beginning (car top) peer-buffer)))
                    (unless (= (window-start peer) start) (set-window-start peer start)))
                  (set-window-vscroll peer (+ (window-vscroll source t)
                                              (* (or (cadr top) 0)
                                                 (frame-char-height (window-frame peer)))) t))))
            ;; Remember both sides after mirroring so the peer's later redisplay
            ;; is not mistaken for another gesture and reflected back again.
            (setf (pi-review--session-scroll-state session) (pi-review--scroll-state session))))))))

(defun pi-review--delete-process-files (process)
  "Remove PROCESS's private vdiff input files, including after cancellation."
  (dolist (key '(vdiff-tmp-a vdiff-tmp-b vdiff-tmp-c))
    (let ((file (process-get process key)))
      (when (and file (file-exists-p file)) (delete-file file)))))

(defun pi-review--normalize-diff-headers (process)
  "Expand compact unified hunk counts in PROCESS's private output.
Vdiff's parser expects explicit counts even when diff omits a count of one."
  (with-current-buffer (process-buffer process)
    (save-excursion
      (goto-char (point-min))
      (while (re-search-forward "^@@ -\\([0-9]+\\)\\(?:,\\([0-9]+\\)\\)? [+]\\([0-9]+\\)\\(?:,\\([0-9]+\\)\\)? @@" nil t)
        (replace-match (format "@@ -%s,%s +%s,%s @@"
                               (match-string 1) (or (match-string 2) "1")
                               (match-string 3) (or (match-string 4) "1")) t t)))))

(defun pi-review--start-vdiff (session)
  "Start vdiff in SESSION's existing panes, without replacing the frame layout."
  (let* ((buffers (pi-review--session-buffers session))
         (windows (pi-review--session-windows session))
         ;; Upstream uses this global during initialization; do not leave it set
         ;; if a user's vdiff-mode hook fails partway through setup.
         (vdiff--temp-session nil)
         (vdiff-2way-layout-function
          (lambda (a b &optional _rotate)
            (set-window-buffer (car windows) a)
            (set-window-buffer (cadr windows) b)
            (select-window (car windows)))))
    (unless (executable-find (car (vdiff-diff-command)))
      (user-error "Cannot generate preview: diff executable is unavailable"))
    (vdiff-buffers (car buffers) (cadr buffers))
    (dolist (buffer buffers)
      (with-current-buffer buffer
        (remove-hook 'window-scroll-functions #'vdiff--scroll-function t)
        (add-hook 'window-scroll-functions #'pi-review--sync-scroll nil t)
        (add-hook 'pre-redisplay-functions #'pi-review--sync-scroll nil t)))
    (setf (pi-review--session-vdiff session) (buffer-local-value 'vdiff--session (car buffers)))
    (let* ((process (get-buffer-process (vdiff-session-process-buffer (pi-review--session-vdiff session))))
           (sentinel (process-sentinel process)))
      (setf (pi-review--session-process session) process)
      (set-process-query-on-exit-flag process nil)
      (process-put process 'vdiff-post-refresh-function (lambda () (pi-review--ready session)))
      ;; A process sentinel can run with any current buffer.  Run the upstream
      ;; sentinel in our snapshot so auto-refinement and folding remain local.
      (set-process-sentinel
       process
       (lambda (proc event)
         (unwind-protect
             (when (cl-every #'buffer-live-p (pi-review--session-buffers session))
               (unless (process-live-p proc) (pi-review--normalize-diff-headers proc))
               (with-current-buffer (car buffers) (funcall sentinel proc event)))
           (unless (process-live-p proc) (pi-review--delete-process-files proc))))))))

(defun pi-review--stop-vdiff (session)
  "Cancel SESSION's pending diff and release its private vdiff resources."
  (let* ((buffers (pi-review--session-buffers session))
         (vdiff (or (pi-review--session-vdiff session)
                    (and (buffer-live-p (car buffers))
                         (buffer-local-value 'vdiff--session (car buffers)))))
         (process (or (pi-review--session-process session)
                      (and vdiff (get-buffer-process (vdiff-session-process-buffer vdiff))))))
    (when process
      ;; A killed upstream process does not delete its input files, and must not
      ;; call back into buffers which are being replaced or closed.
      (set-process-sentinel process #'ignore)
      (when (process-live-p process) (delete-process process))
      (pi-review--delete-process-files process))
    (dolist (buffer buffers)
      (when (buffer-live-p buffer)
        (with-current-buffer buffer
          (remove-hook 'window-scroll-functions #'pi-review--sync-scroll t)
          (remove-hook 'pre-redisplay-functions #'pi-review--sync-scroll t)
          (when vdiff-mode (vdiff-mode -1)))))
    (when vdiff
      (dolist (name (list (vdiff-session-process-buffer vdiff)
                          (vdiff-session-word-diff-output-buffer vdiff)))
        (when-let ((buffer (get-buffer name))) (kill-buffer buffer))))
    (setf (pi-review--session-process session) nil
          (pi-review--session-vdiff session) nil)))

(defun pi-review--main-window ()
  "Return a source window, splitting beside a maximised chat when necessary.
Never reuse a chat, dialog, dedicated pane or side window."
  (or (get-window-with-predicate
       (lambda (window)
         (and (not (window-parameter window 'window-side))
              (not (with-current-buffer (window-buffer window)
                     (or (derived-mode-p 'ghostel-mode) pi-review-mode)))
              (not (window-dedicated-p window))
              (not (window-minibuffer-p window)))))
      (split-window (window-main-window) nil 'left)))

(defun pi-review-close (session)
  "Release SESSION's owned preview views, leaving user replacement views alone."
  (pi-review--stop-vdiff session)
  (pcase-dolist (`(,window ,buffer ,origin)
                (reverse (cl-mapcar #'list (pi-review--session-windows session)
                                    (pi-review--session-buffers session)
                                    (pi-review--session-origins session))))
    (when (and (window-live-p window) (eq (window-buffer window) buffer))
      (cond
       ((and origin (buffer-live-p (car origin)))
        (set-window-buffer window (car origin))
        (set-window-point window (nth 1 origin))
        (set-window-start window (nth 2 origin) t))
       ((eq (window-deletable-p window) t) (delete-window window))
       (t (set-window-buffer window (get-buffer-create "*scratch*")))))
    (dolist (marker (cdr origin)) (set-marker marker nil)))
  (dolist (buffer (pi-review--session-buffers session))
    (when (buffer-live-p buffer) (kill-buffer buffer)))
  (setf (pi-review--session-buffers session) nil
        (pi-review--session-windows session) nil
        (pi-review--session-origins session) nil))

(defun pi-review-quit ()
  "Close this preview without restoring an obsolete frame configuration."
  (interactive)
  (when pi-review--session (pi-review-close pi-review--session)))

;;;###autoload
(defun pi-review-show (file current proposed &optional headers previous)
  "Preview FILE's CURRENT and PROPOSED strings without changing FILE.
Both strings are full-file snapshots.  This function does not approve tools.
HEADERS, a list of two mode-line strings, replaces each side's header line,
for a caller showing something other than a proposal, such as recorded work.
PREVIOUS is replaced only after success, reusing its panes when still owned."
  (when (or (string-match-p "\0" current) (string-match-p "\0" proposed))
    (user-error "Binary files cannot be displayed in the text review"))
  (let* ((configuration (current-window-configuration))
         (session (make-pi-review--session))
         (existing (window-list))
         (reuse (and previous (= (length (pi-review--session-windows previous)) 2)
                     (cl-every (lambda (window) (and (window-live-p window)
                                 (memq (window-buffer window) (pi-review--session-buffers previous))))
                               (pi-review--session-windows previous)))))
    (condition-case err
        (progn
          (push (pi-review--buffer file current 0 (car headers)) (pi-review--session-buffers session))
          (setf (pi-review--session-buffers session)
                (append (pi-review--session-buffers session)
                        (list (pi-review--buffer file proposed 1 (cadr headers)))))
          (with-selected-window (if reuse (car (pi-review--session-windows previous)) (pi-review--main-window))
            (let* ((a (selected-window))
                   (origin (if reuse (car (pi-review--session-origins previous)) (when (memq a existing)
                             (with-current-buffer (window-buffer a)
                               (list (current-buffer) (copy-marker (window-point a))
                                     (copy-marker (window-start a)))))))
                   (b (if reuse (cadr (pi-review--session-windows previous)) (split-window-right))))
              (setf (pi-review--session-windows session) (list a b)
                    (pi-review--session-origins session) (if reuse (pi-review--session-origins previous) (list origin nil)))
              (dolist (buffer (pi-review--session-buffers session))
                (with-current-buffer buffer (setq pi-review--session session)))
              (pi-review--start-vdiff session))))
      (error
       ;; Never restore/kill the previous session's origins on failed replacement.
       (setf (pi-review--session-windows session) nil (pi-review--session-origins session) nil)
       (pi-review-close session)
       (set-window-configuration configuration)
       (signal (car err) (cdr err))))
    (when previous
      (when reuse (setf (pi-review--session-windows previous) nil (pi-review--session-origins previous) nil))
      (pi-review-close previous))
    session))

;;;###autoload
(defun pi-review-file (file proposal)
  "Compare saved FILE with full-file PROPOSAL from another file.
Refuse unsaved source buffers rather than silently compare stale disk content."
  (interactive "fCurrent file: \nfProposed file: ")
  (let ((visiting (find-buffer-visiting file)))
    (when (and visiting (buffer-modified-p visiting))
      (user-error "Current file has unsaved edits; save or resolve them before review")))
  (pi-review-show
   file
   (with-temp-buffer (insert-file-contents file) (buffer-string))
   (with-temp-buffer (insert-file-contents proposal) (buffer-string))))

(provide 'pi-review)
;;; pi-review.el ends here
