;;; emacs-review-bridge.el --- Pair-owned full-file reviews -*- lexical-binding: t; -*-
(require 'ert)
(require 'pi-pair-code)

(ert-deftest pi-pair-review-file-switch-reuses-panes-and-retains-ownership ()
  (save-window-excursion
    (with-temp-buffer
      (switch-to-buffer (current-buffer))
      (setq major-mode 'ghostel-mode)
      (let* ((root temporary-file-directory)
             (id "12345678-1234-1234-1234-123456789abc")
             (args `((phase . "proposal") (id . ,id) (request . 1) (task . nil) (partial . :json-false)
                     (files . [((path . "/tmp/first.el") (before . "head\nold\ntail\n") (after . "head\nnew\ntail\n"))
                               ((path . "/tmp/second.el") (before . "second\n") (after . "SECOND\n"))]))))
        (unwind-protect
            (progn
              (pi-pair-code--diff root args)
              (let* ((first pi-pair-code--preview)
                     (panes (pi-review--session-windows first))
                     (buffers (pi-review--session-buffers first)))
                (should (= (length panes) 2))
                (should (< (car (window-edges (car panes))) (car (window-edges (cadr panes)))))
                (should (cl-every (lambda (buffer) (buffer-local-value 'buffer-read-only buffer)) buffers))
                (should (equal (with-current-buffer (car buffers) (buffer-string)) "head\nold\ntail\n"))
                (should-error (pi-pair-code--diff root '((phase . "bad"))))
                (should (eq first pi-pair-code--preview))
                (with-current-buffer (car buffers) (pi-pair-code--next-file 1))
                (should (equal panes (pi-review--session-windows pi-pair-code--preview)))
                (should (cl-every (lambda (buffer) (not (buffer-live-p buffer))) buffers))
                (should (equal (with-current-buffer (cadr (pi-review--session-buffers pi-pair-code--preview)) (buffer-string)) "SECOND\n"))
                (pi-pair-code-call root "diff_close" `((id . ,id)))
                (should-not pi-pair-code--preview)
                (should (eq (window-buffer) (current-buffer)))))
          (pi-pair-code-reset))))))
