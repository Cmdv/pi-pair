;;; pi-review-test.el --- Preview acceptance tests -*- lexical-binding: t; -*-
(require 'ert)
(require 'pi-review)

(ert-deftest pi-review-highlight-blending ()
  (should (equal (pi-review--blend '(1.0 0.0 0.0) '(0.0 0.0 0.0) 0.5)
                 "#7f0000"))
  (should (equal (pi-review--blend '(1.0 0.0 0.0) '(1.0 1.0 1.0) 0.5)
                 "#ff7f7f")))

(ert-deftest pi-review-theme-highlights-preserve-foregrounds ()
  (with-temp-buffer
    (cl-letf (((symbol-function 'face-background)
               (lambda (face &rest _)
                 (if (eq face 'default) "base" "tint")))
              ((symbol-function 'pi-review--rgb)
               (lambda (colour)
                 (if (equal colour "base") '(0.0 0.0 0.0) '(0.0 1.0 0.0)))))
      (let ((pi-review-highlight-opacity 0.5))
        (pi-review--theme-highlights))
      (dolist (face '(pi-review-added pi-review-removed))
        (let ((spec (cadr (assq face face-remapping-alist))))
          (should (equal (plist-get spec :background) "#007f00"))
          (should-not (plist-member spec :foreground)))))))

(ert-deftest pi-review-insertion-aligns-unchanged-code ()
  (should (equal (pi-review--rows '("a" "b") '("a" "x" "b")
                                 (pi-review--hunks "a\nb\n" "a\nx\nb\n"))
                 '((1 1 nil) (nil 2 t) (2 3 nil)))))

(ert-deftest pi-review-deletion-aligns-unchanged-code ()
  (should (equal (pi-review--rows '("a" "x" "b") '("a" "b")
                                 (pi-review--hunks "a\nx\nb\n" "a\nb\n"))
                 '((1 1 nil) (2 nil t) (3 2 nil)))))

(ert-deftest pi-review-empty-and-final-newline ()
  (should (equal (pi-review--hunks "" "a\n") '((0 0 0 1))))
  (should (equal (pi-review--hunks "a\n" "") '((0 1 0 0))))
  (should (pi-review--hunks "a" "a\n"))
  (should (equal (pi-review--lines "a\n\n") '("a" ""))))

(ert-deftest pi-review-full-file-first-change-and-scroll ()
  (save-window-excursion
    (let* ((prefix (mapconcat (lambda (n) (format ";; line %d" n)) (number-sequence 1 50) "\n"))
           (tail (mapconcat (lambda (n) (format ";; tail %d" n)) (number-sequence 1 10000) "\n"))
           (current (concat prefix "\n(message \"old\")\n" tail))
           (proposed (concat prefix "\n(message \"new\")\n" tail))
           (session (pi-review-show "example.el" current proposed))
           (syntax (mapcar (lambda (buffer) (buffer-local-value 'pi-review--source buffer))
                           (pi-review--session-buffers session))))
      (unwind-protect
          (let* ((buffers (pi-review--session-buffers session))
                 (windows (pi-review--session-windows session)))
            (dolist (buffer buffers)
              (with-current-buffer buffer
                (should buffer-read-only)
                (should (eq (key-binding (kbd "<escape>")) #'pi-review-quit))
                (should-not (eq (key-binding (kbd "q")) #'pi-review-quit))
                (should (string-search "Esc closes" header-line-format))
                (should (= (line-number-at-pos) 51))
                (should (string-match-p ";; tail 10000" (buffer-string)))
                (should (get-text-property (point) 'pi-review-fontified))
                (should-not (get-text-property (1- (point-max)) 'pi-review-fontified))
                (with-current-buffer pi-review--source
                  (should buffer-read-only)
                  (should-not (get-text-property (1- (point-max)) 'face)))))
            (with-current-buffer (car buffers)
              (goto-char (point-min))
              (forward-line 10)
              (set-window-start (car windows) (point))
              (forward-line 4)
              (set-window-point (car windows) (point))
              (pi-review--sync-scroll (car windows) (window-start (car windows))))
            ;; The peer follows both the start and point, so redisplay keeps the start.
            (with-current-buffer (cadr buffers)
              (should (= (line-number-at-pos (window-start (cadr windows))) 11))
              (should (= (line-number-at-pos (window-point (cadr windows))) 15))
              (should (get-text-property (window-start (cadr windows)) 'pi-review-fontified)))
            ;; Scrolling the peer back drives the first pane the same way.
            (with-current-buffer (cadr buffers)
              (set-window-start (cadr windows) (point-min))
              (set-window-point (cadr windows) (point-min))
              (pi-review--sync-scroll (cadr windows) (point-min)))
            (should (= (line-number-at-pos (window-start (car windows))) 1))
            (should (= (line-number-at-pos (window-point (car windows))) 1))
            (dolist (buffer buffers)
              (with-current-buffer buffer
                (should (get-text-property (point-min) 'face))))
            ;; A peer that redisplay moved after the hook ran is caught by the
            ;; settle pass, which is scheduled by every sync and cancelled on quit.
            (should (timerp (pi-review--session-settle-timer session)))
            (with-current-buffer (cadr buffers)
              (goto-char (point-min))
              (forward-line 20)
              (set-window-start (cadr windows) (point) t))
            (let ((pi-review--scrolling t) (redrawn nil))
              (cl-letf (((symbol-function 'force-window-update)
                         (lambda (window) (push window redrawn))))
                (pi-review--settle session (car windows)))
              ;; Redisplay drops a start moved mid-cycle, so the settled peer
              ;; must be asked for a redraw explicitly; the source window is not.
              (should (equal redrawn (list (cadr windows)))))
            (should-not (pi-review--session-settle-timer session))
            (should (= (line-number-at-pos (window-start (cadr windows))) 1)))
        (with-current-buffer (car (pi-review--session-buffers session))
          (call-interactively (key-binding (kbd "<escape>")))))
      (should (cl-every (lambda (buffer) (not (buffer-live-p buffer))) syntax)))))

(ert-deftest pi-ui-preview-close-preserves-replacement-windows-and-unsaved-source ()
  (save-window-excursion
    (with-temp-buffer
      (insert "unsaved source")
      (switch-to-buffer (current-buffer))
      (let* ((source (current-buffer))
             (window (selected-window))
             (preview (pi-review-show "example.el" "old" "new"))
             (other (cadr (pi-review--session-windows preview))))
        (unwind-protect
            (progn
              (should (buffer-modified-p source))
              (should (equal (buffer-string) "unsaved source"))
              (set-window-buffer other (get-buffer-create "*scratch*"))
              (cl-letf (((symbol-function 'set-window-configuration)
                         (lambda (&rest _) (ert-fail "Obsolete full-frame restore"))))
                (pi-review-close preview))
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
  (let ((buffer (pi-review--buffer "example.el" ";; a\n;; b\n"
                                   '((1 1 nil) (nil 2 t) (2 3 nil)) 0)))
    (unwind-protect
        (with-current-buffer buffer
          (forward-line 1)
          (should-not (get-text-property (point) 'pi-review-source-line))
          (forward-line 1)
          (should (= (get-text-property (point) 'pi-review-source-line) 2)))
      (kill-buffer buffer))))
