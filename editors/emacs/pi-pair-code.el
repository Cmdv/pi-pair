;;; pi-pair-code.el --- Code-only views for terminal Pair -*- lexical-binding: t; -*-
;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'cl-lib)
(require 'diff)
(require 'diff-mode)
(require 'json)
(require 'subr-x)

(defvar-local pi-pair-code--overlays nil)
(defvar-local pi-pair-code--preview nil)
(defvar-local pi-pair-code--preview-id nil)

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
  (let ((buffer pi-pair-code--preview))
    (setq pi-pair-code--preview nil pi-pair-code--preview-id nil)
    (when (buffer-live-p buffer)
      (save-current-buffer
        (save-selected-window (quit-windows-on buffer) (kill-buffer buffer))))))

(defun pi-pair-code-reset ()
  "Clear only the code views owned by the current terminal."
  (pi-pair-code--clear) (pi-pair-code--close))

(defun pi-pair-code--display (buffer &optional position)
  (save-current-buffer
    (save-selected-window
      (let ((window (display-buffer buffer '((display-buffer-reuse-window display-buffer-pop-up-window)
                                            (inhibit-same-window . t)))))
        (when (and window position) (set-window-point window position))))))

(defun pi-pair-code--visit (path)
  (let* ((enable-local-eval nil) (enable-local-variables :safe)
         (buffer (or (find-buffer-visiting path) (find-file-noselect path))))
    (with-current-buffer buffer
      (when (and (not (buffer-modified-p)) (file-exists-p path) (not (verify-visited-file-modtime buffer)))
        (revert-buffer t t t)))
    buffer))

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
  (let ((ranges (pi-pair-code--get args 'ranges)) prepared overlays)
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
              (let ((buffer (pi-pair-code--visit path)))
                (with-current-buffer buffer
                  (save-excursion
                    (goto-char (point-min)) (forward-line (1- start))
                    (let* ((begin (point)) (finish (progn (forward-line (1+ (- end start))) (point)))
                           (overlay (make-overlay begin finish)))
                      (overlay-put overlay 'face 'highlight)
                      (push overlay overlays)
                      (pi-pair-code--display buffer begin)))))))
          (pi-pair-code--clear)
          (setq pi-pair-code--overlays overlays overlays nil))
      (mapc #'delete-overlay overlays)))
  '((ok . t)))

(define-derived-mode pi-pair-preview-mode special-mode "Pair snapshot"
  "Read-only snapshot; decisions and source writes happen only in Pi."
  (setq-local font-lock-defaults '((("^+.*" . 'diff-added) ("^-.*" . 'diff-removed) ("^@@.*" . 'diff-hunk-header))))
  (setq-local buffer-undo-list t))

(defun pi-pair-code--uuid-p (value)
  (and (stringp value) (string-match-p "\\`[a-f0-9]\\{8\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{4\\}-[a-f0-9]\\{12\\}\\'" value)))

(defun pi-pair-code--text-p (value)
  (and (stringp value) (<= (string-bytes value) (* 256 1024))
       (not (string-match-p (format "[%c%c]" 0 #xfffd) value))))

(defun pi-pair-code--diff (root args)
  (let ((phase (pi-pair-code--get args 'phase)) (id (pi-pair-code--get args 'id))
        (request (pi-pair-code--get args 'request)) (task (pi-pair-code--get args 'task))
        (partial (pi-pair-code--get args 'partial)) (files (pi-pair-code--get args 'files)))
    (unless (and (pi-pair-code--keys args '(phase id request task partial files))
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
    (let ((text (with-temp-buffer
                  (insert (format "%s -- request %d%s\nDecide in Pi; this snapshot cannot save source files.\n\n"
                                  (if (equal phase "proposal") "PROPOSED" "REVIEW") request (if task (concat " / " task) "")))
                  (dolist (file (append files nil))
                    (let ((path (pi-pair-code--get file 'path)))
                      (insert (format "%s\n%s\n" path (or (pi-pair-code--get file 'why) "")))
                      (if (assq 'unavailable file) (insert (pi-pair-code--get file 'unavailable) "\n")
                        ;; shortcut: synchronous diff is bounded to 900 KiB; use async if previews stall.
                        (let ((before (make-temp-file "pi-pair-before-")) (after (make-temp-file "pi-pair-after-")))
                          (unwind-protect
                              (let ((coding-system-for-write 'utf-8-unix))
                                (write-region (or (pi-pair-code--get file 'before) "") nil before nil 'silent)
                                (write-region (pi-pair-code--get file 'after) nil after nil 'silent)
                                (unless (memq (call-process diff-command nil t nil "-u" "-L" (concat "before/" path) "-L" (concat "after/" path) before after) '(0 1))
                                  (error "Could not render the snapshot diff")))
                            (delete-file before) (delete-file after))))))
                  (buffer-string)))
          (buffer (generate-new-buffer "*Pair snapshot*")))
      (unwind-protect
          (progn
            (with-current-buffer buffer (insert text) (pi-pair-preview-mode) (goto-char (point-min)))
            (pi-pair-code--close)
            (setq pi-pair-code--preview buffer pi-pair-code--preview-id id)
            (pi-pair-code--display buffer)
            (setq buffer nil))
        (when (buffer-live-p buffer) (kill-buffer buffer)))))
  '((ok . t)))

(defun pi-pair-code-call (root method args)
  "Handle a code-only METHOD for ROOT, owned by the current terminal buffer."
  (pcase method
    ("buffer_state" (pi-pair-code--buffers root args))
    ("show" (pi-pair-code--show root args))
    ("open" (unless (pi-pair-code--keys args '(path)) (error "Invalid open"))
     (pi-pair-code--display (pi-pair-code--visit (pi-pair-code--path root (pi-pair-code--get args 'path)))) '((ok . t)))
    ("clear"
     (let ((ids (pi-pair-code--get args 'ids)))
       (cond ((and (pi-pair-code--keys args '(all)) (eq (pi-pair-code--get args 'all) t)) (pi-pair-code--clear))
             ;; Temporary ranges have no annotation ids; valid unknown ids are a no-op.
             ((and (pi-pair-code--keys args '(ids)) (vectorp ids) (> (length ids) 0)
                   (= (length ids) (length (delete-dups (append ids nil))))
                   (cl-every (lambda (id) (and (stringp id) (> (length id) 0))) (append ids nil))))
             (t (error "Invalid clear"))))
     '((ok . t)))
    ("diff" (pi-pair-code--diff root args))
    ("diff_close" (unless (and (pi-pair-code--keys args '(id)) (pi-pair-code--uuid-p (pi-pair-code--get args 'id))) (error "Invalid diff_close"))
     (when (equal (pi-pair-code--get args 'id) pi-pair-code--preview-id) (pi-pair-code--close)) '((ok . t)))
    (_ (error "Unsupported editor method"))))

(provide 'pi-pair-code)
;;; pi-pair-code.el ends here
