;;; emacs-window.el --- Pair window placement checks -*- lexical-binding: t; -*-
(require 'ert)
(require 'pi-pair-terminal)

(ert-deftest pi-pair-window-defaults-right-at-45-percent ()
  (should (eq (default-value 'pi-pair-window-side) 'right))
  (should (= (default-value 'pi-pair-window-size) 0.45)))

(ert-deftest pi-pair-window-sides-sizes-and-popup-precedence ()
  (dolist (side '(left right top bottom))
    (dolist (size '(0.4 12))
      (save-window-excursion
        (delete-other-windows)
        (let ((source (selected-window))
              (terminal (generate-new-buffer "*Pair placement test*"))
              (pi-pair-window-side side) (pi-pair-window-size size)
              ;; A matching bottom popup rule must not win over Pair's settings.
              (display-buffer-alist '(("^\\*Pair " (display-buffer-in-side-window) (side . bottom)))))
          (unwind-protect
              (progn
                (pi-pair-terminal--display terminal)
                (let* ((window (selected-window))
                       (horizontal (memq side '(left right)))
                       (actual (if horizontal (window-total-width window) (window-total-height window)))
                       (expected (if (integerp size) size
                                   (* size (if horizontal (frame-width) (frame-height))))))
                  (should (eq (window-buffer window) terminal))
                  (should (eq (window-parameter window 'window-side) side))
                  (should (<= (abs (- actual expected)) 2))
                  (should (window-live-p source))
                  (should-not (eq window source))
                  ;; Reopening does not accumulate windows.
                  (pi-pair-terminal--display terminal)
                  (should (= (length (window-list)) 2)))
                (with-current-buffer terminal
                  (setq-local pi-pair-terminal--bridge t
                              pi-pair-terminal--source (window-buffer source)))
                ;; A focus-only shortcut must keep a manually resized split, on every side.
                (let ((window (selected-window)))
                  (window-resize window (if (integerp size) 2 -2) (memq side '(left right)))
                  (let ((edges (mapcar #'window-edges (list source window))))
                    (dotimes (_ 3)
                      (pi-pair-toggle)
                      (should (eq (selected-window) source))
                      (should (equal (mapcar #'window-edges (list source window)) edges))
                      (pi-pair-toggle)
                      (should (eq (selected-window) window))
                      (should (= (length (window-list)) 2))
                      (should (equal (mapcar #'window-edges (list source window)) edges))))))
            (kill-buffer terminal)))))))

(ert-deftest pi-pair-window-switch-moves-existing-terminal-and-keeps-source ()
  (save-window-excursion
    (delete-other-windows)
    (let ((source (current-buffer))
          (terminal (generate-new-buffer "*Pair move test*"))
          (pi-pair-window-side 'bottom) (pi-pair-window-size 0.4))
      (unwind-protect
          (progn
            (with-current-buffer terminal (setq pi-pair-terminal--bridge 'test))
            (pi-pair-switch)
            (should (eq (window-parameter (selected-window) 'window-side) 'bottom))
            (setq pi-pair-window-side 'right)
            (pi-pair-switch)
            (should (eq (window-buffer (selected-window)) terminal))
            (should (eq (window-parameter (selected-window) 'window-side) 'right))
            (should (= (length (window-list)) 2))
            (pi-pair-to-editor)
            (should (eq (current-buffer) source))
            (should (buffer-live-p terminal)))
        (kill-buffer terminal)))))

(ert-deftest pi-pair-window-invalid-settings-leave-windows-alone ()
  (save-window-excursion
    (delete-other-windows)
    (let ((terminal (generate-new-buffer "*Pair invalid placement*")))
      (unwind-protect
          (progn
            (let ((pi-pair-window-side 'invalid))
              (should-error (pi-pair-terminal--display terminal) :type 'user-error))
            (dolist (size '(0 -2 1.0 2.0 "wide" nil))
              (let ((pi-pair-window-size size))
                (should-error (pi-pair-terminal--display terminal) :type 'user-error)))
            (should (= (length (window-list)) 1)))
        (kill-buffer terminal)))))

(ert-deftest pi-pair-window-launch-uses-configured-placement ()
  (pi-pair-test-with-setup
    (let ((pi-pair-window-side 'left) (pi-pair-window-size 0.4))
      (let ((terminal (pi-pair root)))
        (should (eq (window-buffer (selected-window)) terminal))
        (should (eq (window-parameter (selected-window) 'window-side) 'left))
        (should (eq (buffer-local-value 'pi-pair-terminal--source terminal) source))))))
