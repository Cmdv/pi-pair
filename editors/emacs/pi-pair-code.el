;;; pi-pair-code.el --- Code-only views for terminal Pair -*- lexical-binding: t; -*-
;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'cl-lib)
(require 'pi-review)
(require 'json)
(require 'subr-x)

(defvar-local pi-pair-code--overlays nil)
(defvar-local pi-pair-code--preview nil)
(defvar-local pi-pair-code--preview-id nil)
(defvar-local pi-pair-code--preview-args nil)
(defvar-local pi-pair-code--preview-index 0)
(defvar-local pi-pair-code--owner nil)
(defvar-local pi-pair-code--temporary nil
  "Read-only previews Pair made to highlight a card in a file no buffer visits.
They close when the highlight moves on.")
(defvar-local pi-pair-code--preview-of nil
  "In a highlight preview: (PATH . MODTIME) of the file it copies.")
(put 'pi-pair-code--preview-of 'permanent-local t)

(defun pi-pair-code--get (object key) (alist-get key object nil nil #'equal))
(defun pi-pair-code--keys (value keys)
  (and (listp value) (= (length value) (length keys))
       (equal (sort (mapcar #'car value) #'string<) (sort (copy-sequence keys) #'string<))))

(defun pi-pair-code--path (root path &optional absolute)
  (unless (and (stringp path) (< 0 (length path) 4097)
               (not (string-match-p "[[:cntrl:]]" path)) (not (file-remote-p path))
               (or (and absolute (file-name-absolute-p path))
                   (and (not (file-name-absolute-p path)) (not (string-match-p "[\\\\:]" path))
                        (cl-every (lambda (part) (not (member part '("" "." "..")))) (split-string path "/")))))
    (error "Invalid editor path"))
  (let ((target (file-truename (expand-file-name path root))))
    (unless (or absolute (file-in-directory-p target root)) (error "Source path leaves the project"))
    target))

(defun pi-pair-code--clear ()
  (mapc #'delete-overlay pi-pair-code--overlays)
  (setq pi-pair-code--overlays nil))

(defun pi-pair-code--close ()
  (let ((session pi-pair-code--preview))
    (setq pi-pair-code--preview nil pi-pair-code--preview-id nil pi-pair-code--preview-args nil)
    (when session
      (save-current-buffer (save-selected-window (pi-review-close session))))))

(defun pi-pair-code-reset ()
  "Clear only the code views owned by the current terminal."
  (pi-pair-code--clear) (pi-pair-code--release) (pi-pair-code--close))

(defun pi-pair-code--display (buffer &optional position)
  (save-current-buffer
    (save-selected-window
      (let* ((before (window-list-1 nil 'nomini t))
             (window (or (get-buffer-window buffer)
                         (display-buffer buffer '((display-buffer-reuse-window display-buffer-pop-up-window)
                                                  (inhibit-same-window . t))))))
        ;; A window Pair opened closes again with the last preview it shows.
        (when (and window (not (memq window before))) (set-window-parameter window 'pi-pair-code-made t))
        (when (and window position) (set-window-point window position))
        window))))

(defun pi-pair-code--visit (path)
  "The buffer visiting PATH, opened for real if none does, refreshed from disk when clean."
  (let* ((enable-local-eval nil) (enable-local-variables :safe)
         (buffer (or (find-buffer-visiting path) (find-file-noselect path))))
    (with-current-buffer buffer
      (when (and (not (buffer-modified-p)) (file-exists-p path) (not (verify-visited-file-modtime buffer)))
        (revert-buffer t t t)))
    buffer))

(defun pi-pair-code--preview-for (path)
  "This terminal's highlight preview of PATH, if it has one."
  (cl-find-if (lambda (buffer) (and (buffer-live-p buffer)
                                    (equal (car (buffer-local-value 'pi-pair-code--preview-of buffer)) path)))
              pi-pair-code--temporary))

(defun pi-pair-code--preview (path root)
  "A read-only copy of PATH, named relative to ROOT, for highlighting only.
It does not visit the file and runs none of the mode's hooks, so no LSP server,
linter or version-control gutter starts for every card passed on the way; Edit
file opens the real file with all of them."
  (let ((modtime (file-attribute-modification-time (file-attributes path)))
        (buffer (pi-pair-code--preview-for path)))
    (unless (and buffer (equal (cdr (buffer-local-value 'pi-pair-code--preview-of buffer)) modtime))
      (unless buffer
        (setq buffer (generate-new-buffer (format "%s · Pair" (file-relative-name path root))))
        (push buffer pi-pair-code--temporary))
      (with-current-buffer buffer
        (let ((inhibit-read-only t) (enable-local-variables nil))
          (erase-buffer)
          (when (file-regular-p path) (insert-file-contents path))
          (setq default-directory (file-name-directory path))
          (let ((buffer-file-name path)) (delay-mode-hooks (set-auto-mode)))
          (font-lock-mode 1)
          (when (fboundp 'display-line-numbers-mode) (display-line-numbers-mode 1))
          (setq pi-pair-code--preview-of (cons path modtime)
                buffer-read-only t buffer-undo-list t
                header-line-format
                (propertize (if (file-exists-p path)
                                " Pair preview, read-only · Enter on the card (or Edit file) opens the file"
                              " Pair preview · this file does not exist yet")
                            'face 'shadow))
          (set-buffer-modified-p nil))))
    buffer))

(defun pi-pair-code--skip (_window buffer _bury-or-kill)
  "Non-nil for a buffer a window giving back a preview must not show: another preview,
or one some window shows already, such as the Pair terminal itself."
  (or (buffer-local-value 'pi-pair-code--preview-of buffer) (get-buffer-window buffer t)))

(defun pi-pair-code--vacate (buffer)
  "Give back the windows showing BUFFER, a preview about to close. A window Pair opened
for it closes; any other shows what it did before. Left to Emacs, killing the preview
would show the most recent buffer there instead, which is the Pair terminal."
  (dolist (window (get-buffer-window-list buffer 'nomini t))
    (if (and (window-parameter window 'pi-pair-code-made) (eq (window-deletable-p window) t))
        (delete-window window)
      (let ((switch-to-prev-buffer-skip #'pi-pair-code--skip))
        (switch-to-prev-buffer window 'kill))
      (when (eq (window-buffer window) buffer)
        (set-window-buffer
         window (or (cl-find-if (lambda (other) (not (or (eq other buffer) (string-prefix-p " " (buffer-name other))
                                                          (pi-pair-code--skip window other nil))))
                                (buffer-list))
                    (get-buffer-create "*scratch*")))))))

(defun pi-pair-code--release (&optional keep)
  "Close this terminal's highlight previews that are not in KEEP, giving their windows back."
  (setq pi-pair-code--temporary
        (cl-remove-if-not
         (lambda (buffer)
           (cond ((not (buffer-live-p buffer)) nil)
                 ((memq buffer keep) t)
                 (t (pi-pair-code--vacate buffer) (kill-buffer buffer) nil)))
         pi-pair-code--temporary)))

(defun pi-pair-code--spot ()
  "Reuse this terminal's preview pane, or borrow an available source window."
  (or (cl-some (lambda (buffer) (and (buffer-live-p buffer) (get-buffer-window buffer))) pi-pair-code--temporary)
      (cl-find-if
       (lambda (window)
         (and (not (window-dedicated-p window))
              (not (window-parameter window 'window-side))
              (not (window-parameter window 'no-other-window))
              (not (eq (window-buffer window) (current-buffer)))
              (with-current-buffer (window-buffer window)
                (not (or pi-pair-code--preview-of
                         (bound-and-true-p pi-review-mode)
                         (bound-and-true-p pi-pair-terminal--bridge))))))
       (window-list))))

(defun pi-pair-code--buffers (root args)
  (let ((paths (pi-pair-code--get args 'paths)))
    (unless (and (pi-pair-code--keys args '(paths)) (vectorp paths) (> (length paths) 0)
                 (= (length paths) (length (delete-dups (append paths nil)))))
      (error "Invalid buffer_state paths"))
    `((ok . t) (buffers . ,(vconcat
      (mapcar (lambda (path)
                (let ((target (pi-pair-code--path root path t)) (open nil) (modified nil))
                  (dolist (buffer (buffer-list))
                    (with-current-buffer buffer
                      (when (and buffer-file-name (not (file-remote-p buffer-file-name))
                                 (or (equal target (file-truename buffer-file-name)) (file-equal-p target buffer-file-name)))
                        (setq open t modified (or modified (buffer-modified-p))))))
                  `((path . ,path) (open . ,(if open t :json-false)) (modified . ,(if modified t :json-false)))))
              (append paths nil)))))))

(defun pi-pair-code--show (root args)
  (let ((ranges (pi-pair-code--get args 'ranges)) (spot (pi-pair-code--spot)) prepared overlays shown)
    (unless (and (pi-pair-code--keys args '(ranges)) (vectorp ranges) (> (length ranges) 0)) (error "Invalid ranges"))
    (dolist (range (append ranges nil))
      (let ((start (pi-pair-code--get range 'start_line)) (end (pi-pair-code--get range 'end_line)))
        (unless (and (pi-pair-code--keys range '(path start_line end_line))
                     (integerp start) (integerp end) (<= 1 start end 9007199254740991)) (error "Invalid range"))
        (push (list (pi-pair-code--path root (pi-pair-code--get range 'path)) start end) prepared)))
    (unwind-protect
        (progn
          (dolist (range (nreverse prepared))
            (pcase-let ((`(,path ,start ,end) range))
              ;; A file the user has open is highlighted there; any other gets a light preview.
              (let ((buffer (if (find-buffer-visiting path) (pi-pair-code--visit path) (pi-pair-code--preview path root))))
                (push buffer shown)
                (with-current-buffer buffer
                  (save-excursion
                    (goto-char (point-min)) (forward-line (1- start))
                    (let* ((begin (point)) (finish (progn (forward-line (1+ (- end start))) (point)))
                           (overlay (make-overlay begin finish)))
                      (overlay-put overlay 'face 'highlight)
                      (push overlay overlays)
                      (if (and (window-live-p spot) (not (get-buffer-window buffer)))
                          (progn
                            ;; A real editor pane is borrowed, even if Pair originally created it.
                            (unless (buffer-local-value 'pi-pair-code--preview-of (window-buffer spot))
                              (set-window-parameter spot 'pi-pair-code-made nil))
                            (set-window-buffer spot buffer) (set-window-point spot begin) (setq spot nil))
                        (when (eq (pi-pair-code--display buffer begin) spot)
                          (setq spot nil)))))))))
          (pi-pair-code--clear)
          (setq pi-pair-code--overlays overlays overlays nil)
          (pi-pair-code--release shown))
      (mapc #'delete-overlay overlays)))
  '((ok . t)))

(defun pi-pair-code--open-location (root args)
  "Focus a real source window with the cursor at the start of a card range, unhighlighted."
  (let ((start (pi-pair-code--get args 'start_line)) (end (pi-pair-code--get args 'end_line)))
    (unless (and (pi-pair-code--keys args '(path start_line end_line))
                 (integerp start) (integerp end) (<= 1 start end 9007199254740991))
      (error "Invalid source location"))
    (let* ((path (pi-pair-code--path root (pi-pair-code--get args 'path)))
           (_ (unless (file-regular-p path) (error "The source file is unavailable on disk")))
           (buffer (pi-pair-code--visit path))
           (preview (pi-pair-code--preview-for path))
           (spot (and preview (get-buffer-window preview)))
           (position (with-current-buffer buffer
                       (save-restriction
                         (widen)
                         (unless (<= end (count-lines (point-min) (point-max)))
                           (error "The card range is outside the current source"))
                         (save-excursion (goto-char (point-min)) (forward-line (1- start)) (point)))))
           (window (if (and (window-live-p spot) (not (get-buffer-window buffer)))
                       (progn (set-window-buffer spot buffer) spot)
                     (pi-pair-code--display buffer position))))
      (unless (window-live-p window) (error "The source window could not be opened"))
      ;; Editing ends the highlight: the real file takes the preview's place, the cursor
      ;; at the start of the range and nothing marked.
      (pi-pair-code--clear)
      (pi-pair-code--release)
      (select-window window)
      (goto-char position)
      (unless (pos-visible-in-window-p position window) (recenter))))
  '((ok . t)))

(defun pi-pair-code--review-file (args index)
  "Display a complete before/after pair, retaining this terminal's ownership."
  (let* ((owner (current-buffer)) (files (pi-pair-code--get args 'files)) (file (aref files index))
         (unavailable (pi-pair-code--get file 'unavailable))
         (label (format "%s / %s / %d of %d%s%s -- decide in Pi; n/p files; TAB/S-TAB hunks; Esc closes"
                        (if (equal (pi-pair-code--get args 'phase) "proposal") "PROPOSED" "REVIEW") (pi-pair-code--get file 'path)
                        (1+ index) (length files)
                        (if (eq (pi-pair-code--get args 'partial) t) " / partial" "")
                        (if (eq (pi-pair-code--get file 'changedSince) t) " / saved file changed since" "")))
         (session (pi-review-show (pi-pair-code--get file 'path)
                                 (or unavailable (pi-pair-code--get file 'before) "")
                                 (or unavailable (pi-pair-code--get file 'after))
                                 (list (concat "BEFORE / " label) (concat "AFTER / " label))
                                 pi-pair-code--preview)))
    (dolist (buffer (pi-review--session-buffers session))
      (with-current-buffer buffer
        (setq-local pi-pair-code--owner owner)
        (let ((map (copy-keymap pi-review-mode-map)))
          (define-key map (kbd "n") (lambda () (interactive) (pi-pair-code--next-file 1)))
          (define-key map (kbd "p") (lambda () (interactive) (pi-pair-code--next-file -1)))
          (setf (alist-get 'pi-review-mode minor-mode-overriding-map-alist) map))))
    (setq pi-pair-code--preview session pi-pair-code--preview-args args
          pi-pair-code--preview-id (pi-pair-code--get args 'id) pi-pair-code--preview-index index)))

(defun pi-pair-code--next-file (delta)
  (when (buffer-live-p pi-pair-code--owner)
    (with-current-buffer pi-pair-code--owner
      (when pi-pair-code--preview-args
        (pi-pair-code--review-file pi-pair-code--preview-args
          (mod (+ pi-pair-code--preview-index delta) (length (pi-pair-code--get pi-pair-code--preview-args 'files))))))))

(defun pi-pair-code--uuid-p (value)
  (and (stringp value) (string-match-p "\\`[a-f0-9]\\{8\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{12\\}\\'" value)))

(defun pi-pair-code--text-p (value)
  (and (stringp value) (<= (string-bytes value) (* 256 1024))
       (not (string-match-p (format "[%c%c]" 0 #xfffd) value))))

(defun pi-pair-code--diff (root args)
  (let ((phase (pi-pair-code--get args 'phase)) (id (pi-pair-code--get args 'id))
        (request (pi-pair-code--get args 'request)) (task (pi-pair-code--get args 'task))
        (partial (pi-pair-code--get args 'partial)) (files (pi-pair-code--get args 'files)))
    (unless (and (pi-pair-code--keys (assq-delete-all 'focus (copy-sequence args)) '(phase id request task partial files))
                 (or (not (assq 'focus args)) (memq (pi-pair-code--get args 'focus) '(t :json-false)))
                 (member phase '("proposal" "review")) (pi-pair-code--uuid-p id)
                 (integerp request) (<= 1 request 9007199254740991)
                 (or (null task) (and (stringp task) (< 0 (length task) 1025)))
                 (memq partial '(t :json-false)) (vectorp files) (<= 1 (length files) 64)
                 (<= (string-bytes (json-serialize args :null-object nil :false-object :json-false)) (* 900 1024)))
      (error "Invalid diff"))
    (dolist (file (append files nil))
      (let ((keys (mapcar #'car file)) (before (pi-pair-code--get file 'before)) (after (pi-pair-code--get file 'after))
            (unavailable (pi-pair-code--get file 'unavailable)) (why (pi-pair-code--get file 'why))
            (requests (pi-pair-code--get file 'requests)) (changed (assq 'changedSince file)))
        (unless (and (memq 'path keys) (= (length keys) (length (delete-dups (copy-sequence keys))))
                     (cl-every (lambda (key) (memq key '(path before after unavailable why requests changedSince))) keys)
                     (or (not (assq 'why file)) (and (stringp why) (not (string-empty-p (string-trim why))) (<= (length why) 300)))
                     (or (not changed) (memq (cdr changed) '(t :json-false)))
                     (or (not (assq 'requests file)) (and (vectorp requests) (<= (length requests) 1024)
                       (cl-every (lambda (n) (and (integerp n) (<= 1 n 9007199254740991))) (append requests nil))))
                     (if (assq 'unavailable file)
                         (and (stringp unavailable) (< 0 (length unavailable) 201) (not (assq 'before file)) (not (assq 'after file)))
                       (and (assq 'before file) (assq 'after file) (or (null before) (pi-pair-code--text-p before))
                            (pi-pair-code--text-p after) (not (equal before after)))))
          (error "Invalid diff file"))
        (pi-pair-code--path root (pi-pair-code--get file 'path) (equal phase "proposal"))))
    ;; shortcut: synchronous diff is bounded to 256 KiB per side; use async if previews stall.
    (pi-pair-code--review-file args 0)
    (when (eq (pi-pair-code--get args 'focus) t)
      (select-window (cadr (pi-review--session-windows pi-pair-code--preview)))))
  '((ok . t)))

(defun pi-pair-code-call (root method args)
  "Handle a code-only METHOD for ROOT, owned by the current terminal buffer."
  (pcase method
    ("buffer_state" (pi-pair-code--buffers root args))
    ("show" (pi-pair-code--show root args))
    ("open_location" (pi-pair-code--open-location root args))
    ("open" (unless (pi-pair-code--keys args '(path)) (error "Invalid open"))
     (pi-pair-code--display (pi-pair-code--visit (pi-pair-code--path root (pi-pair-code--get args 'path)))) '((ok . t)))
    ("clear"
     (unless (and (pi-pair-code--keys args '(all)) (eq (pi-pair-code--get args 'all) t)) (error "Invalid clear"))
     (pi-pair-code--clear) (pi-pair-code--release)
     '((ok . t)))
    ("diff" (pi-pair-code--diff root args))
    ("diff_close" (unless (and (pi-pair-code--keys args '(id)) (pi-pair-code--uuid-p (pi-pair-code--get args 'id))) (error "Invalid diff_close"))
     (when (equal (pi-pair-code--get args 'id) pi-pair-code--preview-id) (pi-pair-code--close)) '((ok . t)))
    (_ (error "Unsupported editor method"))))

(provide 'pi-pair-code)
;;; pi-pair-code.el ends here
