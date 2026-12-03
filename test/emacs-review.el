;;; pi-review-test.el --- Preview acceptance tests -*- lexical-binding: t; -*-
(require 'ert)
(require 'pi-review)

(defun pi-review-test--wait (session)
  "Wait for SESSION's actual async vdiff process, not the upstream test mode."
  (let ((deadline (+ (float-time) 5)))
    (while (and (not (pi-review--session-ready session)) (< (float-time) deadline))
      (accept-process-output nil 0.01))
    (should (pi-review--session-ready session))))

(ert-deftest pi-review-insertion-aligns-unchanged-code ()
  (save-window-excursion
    (let ((session (pi-review-show "example.el" "a\nb\nc\n" "a\nx\nb\nc\n")))
      (unwind-protect
          (progn
            (pi-review-test--wait session)
            (with-current-buffer (car (pi-review--session-buffers session))
              ;; Vdiff aligns through overlays and line maps, never spacer bytes.
              (should (equal (buffer-string) "a\nb\nc\n"))
              (should (= (car (vdiff--translate-line 3 'a 'b)) 4))
              (should (cl-some (lambda (ovr) (eq (overlay-get ovr 'vdiff-type) 'subtraction))
                               (overlays-in (point-min) (point-max))))))
        (pi-review-close session)))))

(ert-deftest pi-review-deletion-aligns-unchanged-code ()
  (save-window-excursion
    (let ((session (pi-review-show "example.el" "a\nx\nb\nc\n" "a\nb\nc\n")))
      (unwind-protect
          (progn
            (pi-review-test--wait session)
            (with-current-buffer (cadr (pi-review--session-buffers session))
              (should (equal (buffer-string) "a\nb\nc\n"))
              (should (= (car (vdiff--translate-line 3 'b 'a)) 4))
              (should (cl-some (lambda (ovr) (eq (overlay-get ovr 'vdiff-type) 'subtraction))
                               (overlays-in (point-min) (point-max))))))
        (pi-review-close session)))))

(ert-deftest pi-review-empty-and-final-newline ()
  (save-window-excursion
    (dolist (pair '(("" "a\n") ("a\n" "") ("old\n" "new\n") ("a" "a\n") ("" "\n") ("" "")))
      (let ((session (pi-review-show "example.el" (car pair) (cadr pair))))
        (unwind-protect
            (progn
              (pi-review-test--wait session)
              (when (member pair '(("" "a\n") ("a\n" "") ("old\n" "new\n")))
                (should (vdiff-session-diff-data (pi-review--session-vdiff session))))
              (cl-mapc (lambda (buffer expected)
                         (with-current-buffer buffer
                           (should (equal (buffer-string) expected))
                           (should buffer-read-only)
                           (when (string-empty-p expected)
                             (should (string-search "empty file" header-line-format)))
                           (when (equal expected "a")
                             (should (string-search "no final newline" header-line-format)))))
                       (pi-review--session-buffers session) pair))
          (pi-review-close session))))))

(ert-deftest pi-review-full-file-first-change-and-scroll ()
  (save-window-excursion
    (with-temp-buffer
      (switch-to-buffer (current-buffer))
      (setq major-mode 'ghostel-mode)
      (let* ((origin (selected-window))
             (prefix (mapconcat (lambda (n) (format ";; line %d" n)) (number-sequence 1 50) "\n"))
             (tail (mapconcat (lambda (n) (format ";; tail %d" n)) (number-sequence 1 10000) "\n"))
             (current (concat prefix "\n(message \"old\")\n" tail "\n"))
             (proposed (concat prefix "\n(message \"new\")\n;; inserted\n" tail "\n"))
             (global-refine (default-value 'vdiff-auto-refine))
             (global-folding (default-value 'vdiff-disable-folding))
             (global-lock (default-value 'vdiff-lock-scrolling))
             (session (pi-review-show "example.el" current proposed))
             (buffers (pi-review--session-buffers session))
             (windows (pi-review--session-windows session))
             (vdiff (pi-review--session-vdiff session)))
        (unwind-protect
            (progn
              (pi-review-test--wait session)
              (should (eq (selected-window) origin))
              (should (eq global-refine (default-value 'vdiff-auto-refine)))
              (should (eq global-folding (default-value 'vdiff-disable-folding)))
              (should (eq global-lock (default-value 'vdiff-lock-scrolling)))
              (cl-mapc (lambda (buffer text)
                         (with-current-buffer buffer
                           (should (equal (buffer-string) text))
                           (should (eq major-mode 'emacs-lisp-mode))
                           (should buffer-read-only)
                           (should-not buffer-file-name)
                           (should-not (buffer-modified-p))
                           (should-error (insert "not allowed") :type 'buffer-read-only)
                           (should (eq (key-binding (kbd "<escape>")) #'pi-review-quit))
                           (should (eq (key-binding (kbd "TAB")) #'vdiff-next-hunk))
                           (should (string-search "Esc closes" header-line-format))
                           (should (= (line-number-at-pos) 51))
                           (should (text-property-any (line-beginning-position) (line-end-position)
                                                      'face 'font-lock-string-face))
                           (should vdiff-lock-scrolling)
                           (should (memq #'pi-review--sync-scroll window-scroll-functions))
                           (should (memq #'pi-review--sync-scroll pre-redisplay-functions))
                           (should (cl-some (lambda (ovr) (overlay-get ovr 'vdiff-refinement))
                                            (overlays-in (point-min) (point-max))))))
                       buffers (list current proposed))
              ;; Hover-scroll either preview while Pi remains selected. No
              ;; preview pre-command hook runs in this case, unlike keyboard scroll.
              (with-current-buffer (car buffers)
                (goto-char (point-min))
                (forward-line 10)
                (set-window-start (car windows) (point))
                (forward-line 4)
                (set-window-point (car windows) (point))
                (let ((vdiff--new-command nil))
                  (run-hook-with-args 'window-scroll-functions (car windows) (window-start (car windows)))))
              (with-current-buffer (cadr buffers)
                (should (= (line-number-at-pos (window-start (cadr windows))) 11))
                (should (= (line-number-at-pos (window-point (cadr windows))) 15)))
              ;; Batch Emacs has no GUI pixels; model pixel-only scroll state to
              ;; exercise redisplay synchronization and suppress mirrored feedback.
              (let ((pixels (list (cons (car windows) 7) (cons (cadr windows) 0))))
                (cl-letf (((symbol-function 'window-vscroll)
                           (lambda (window &optional _pixels-p) (alist-get window pixels)))
                          ((symbol-function 'set-window-vscroll)
                           (lambda (window value &optional _pixels-p) (setf (alist-get window pixels) value))))
                  (with-current-buffer (car buffers)
                    (run-hook-with-args 'pre-redisplay-functions (car windows)))
                  (should (= (alist-get (cadr windows) pixels) 7))
                  (with-current-buffer (cadr buffers)
                    (run-hook-with-args 'pre-redisplay-functions (cadr windows)))
                  (should (= (alist-get (car windows) pixels) 7))))
              ;; After the inserted line, follow vdiff's mapping rather than
              ;; copying raw source line numbers to the peer.
              (with-current-buffer (cadr buffers)
                (goto-char (point-min))
                (forward-line 75)
                (set-window-start (cadr windows) (point))
                (forward-line 4)
                (set-window-point (cadr windows) (point))
                (run-hook-with-args 'window-scroll-functions (cadr windows) (window-start (cadr windows))))
              (with-current-buffer (car buffers)
                (should (= (line-number-at-pos (window-start (car windows))) 75))
                (should (= (line-number-at-pos (window-point (car windows))) 79)))
              (with-current-buffer (cadr buffers)
                (goto-char (point-min))
                (set-window-start (cadr windows) (point))
                (set-window-point (cadr windows) (point))
                (run-hook-with-args 'window-scroll-functions (cadr windows) (point-min)))
              (should (= (window-start (car windows)) 1))
              (should (= (window-point (car windows)) 1))
              (should (eq (selected-window) origin)))
          (with-current-buffer (car buffers)
            (call-interactively (key-binding (kbd "<escape>")))))
        (should (cl-every (lambda (buffer) (not (buffer-live-p buffer))) buffers))
        (should-not (get-buffer (vdiff-session-process-buffer vdiff)))
        (should-not (get-buffer (vdiff-session-word-diff-output-buffer vdiff)))))))

(ert-deftest pi-ui-preview-close-preserves-replacement-windows-and-unsaved-source ()
  (save-window-excursion
    (with-temp-buffer
      (insert "unsaved source")
      (switch-to-buffer (current-buffer))
      (let* ((source (current-buffer))
             (window (selected-window))
             (preview (pi-review-show "example.el" "old" "new"))
             (process (pi-review--session-process preview))
             (files (mapcar (lambda (key) (process-get process key)) '(vdiff-tmp-a vdiff-tmp-b)))
             (other (cadr (pi-review--session-windows preview))))
        (unwind-protect
            (progn
              (should (buffer-modified-p source))
              (should (equal (buffer-string) "unsaved source"))
              (set-window-buffer other (get-buffer-create "*scratch*"))
              (cl-letf (((symbol-function 'set-window-configuration)
                         (lambda (&rest _) (ert-fail "Obsolete full-frame restore"))))
                (pi-review-close preview))
              (should-not (process-live-p process))
              (should-not (cl-some #'file-exists-p files))
              (should (eq (window-buffer window) source))
              (should (window-live-p other))
              (should (eq (window-buffer other) (get-buffer "*scratch*")))
              (should (buffer-modified-p source))
              (should (equal (buffer-string) "unsaved source")))
          (pi-review-close preview))))))

(ert-deftest pi-ui-preview-failed-split-rolls-back-without-data-loss ()
  (save-window-excursion
    (with-temp-buffer
      (insert "unsaved")
      (switch-to-buffer (current-buffer))
      (let ((windows (window-list)) (buffers (buffer-list)))
        (cl-letf (((symbol-function 'split-window-right) (lambda (&rest _) (error "Too narrow"))))
          (should-error (pi-review-show "example.el" "old" "new")))
        (should (equal (window-list) windows))
        (should (eq (window-buffer) (current-buffer)))
        (should (equal (buffer-string) "unsaved"))
        (should (cl-every (lambda (buffer) (memq buffer buffers)) (buffer-list)))))))

(ert-deftest pi-review-spacer-has-no-source-number ()
  ;; Alignment is now display-only: native line numbers and syntax see only the
  ;; exact source, not inserted spacer rows or an auxiliary syntax buffer.
  (let ((buffer (pi-review--buffer "example.el" ";; a\n;; b\n" 0)))
    (unwind-protect
        (with-current-buffer buffer
          (forward-line 1)
          (should (looking-at-p ";; b"))
          (should (= (line-number-at-pos) 2))
          (should display-line-numbers)
          (should-not (get-text-property (point) 'line-prefix)))
      (kill-buffer buffer))))
