;;; pi-pair-package-test.el --- Package compatibility and setup recipes -*- lexical-binding: t; -*-

(require 'package)
(require 'pi-pair-test-helpers)
(require 'pi-doom)

(ert-deftest pi-pair-package-declares-the-extracted-native-interface ()
  (dolist (entry `((,(symbol-file 'pi) pi ,pi-version)
                   (,(symbol-file 'pi-pair-mode) pi-pair "0.1.0")))
    (with-temp-buffer
      (setq buffer-file-name (concat (file-name-sans-extension (car entry)) ".el"))
      (insert-file-contents buffer-file-name)
      (let ((metadata (package-buffer-info)))
        (should (eq (package-desc-name metadata) (nth 1 entry)))
        (should (equal (package-version-join (package-desc-version metadata)) (nth 2 entry)))
        (should (equal (cadr (assq 'emacs (package-desc-reqs metadata))) '(29 1)))
        (when (eq (nth 1 entry) 'pi-pair)
          (should (equal (cadr (assq 'pi (package-desc-reqs metadata))) '(0 2 0))))))))

(ert-deftest pi-pair-direct-load-rejects-the-old-native-interface ()
  (let ((pi-version "0.1.0"))
    (let ((error (should-error (load (symbol-file 'pi-pair-mode) nil t))))
      (should (string-match-p "requires pi 0.2.0" (error-message-string error))))))

(ert-deftest pi-pair-direct-load-requires-native-busy-control-support ()
  (cl-letf (((symbol-function 'pi--separate-dialog-window) nil))
    (let ((error (should-error (load (symbol-file 'pi-pair-mode) nil t))))
      (should (string-match-p "busy controls require updated native Pi" (error-message-string error))))))

(ert-deftest pi-pair-plain-and-doom-setup-recipes-are-idempotent ()
  (dolist (pair-first '(nil t))
    (let ((pi-chat-created-hook nil)
          (pi-chat-opened-hook nil)
          (pi-source-escape-functions nil)
          (doom-escape-hook nil)
          (doom-load-theme-hook nil)
          (pi-doom-mode nil))
      (unwind-protect
          (cl-letf (((symbol-function 'pi--launch)
                     (lambda (&rest _) (ert-fail "Configuration must not launch Pi"))))
            (dotimes (_ 2)
              (if pair-first
                  (progn (pi-pair-setup) (pi-doom-mode 1))
                (pi-doom-mode 1) (pi-pair-setup)))
            (pi-test--with-session
              (with-current-buffer (pi-session-transcript session)
                (should pi-pair-mode)
                (should doom-real-buffer-p)
                (should (eq (key-binding (kbd "C-c C-p")) #'pi-pair-menu))
                (dolist (entry pi-pair--hooks)
                  (should (= 1 (cl-count (cdr entry) (symbol-value (car entry))))))
                (should-not (pi-session-process session))))
            (should (= 1 (cl-count #'pi-pair--enable pi-chat-created-hook)))
            (should (= 1 (cl-count #'pi-doom--mark-real pi-chat-created-hook)))
            ;; The leader menu is only p, a and Pair's notes list: no key per command of a chat, as there can be several.
            (should-not (lookup-key pi-command-map (kbd "h")))
            (should (eq (lookup-key pi-command-map (kbd "l")) #'pi-notes-toggle))
            (should (eq (lookup-key pi-command-map (kbd "p")) #'pi))
            (should (eq (lookup-key pi-command-map (kbd "a")) #'pi-add-context))
            (dolist (key '("t" "n" "r" "k" "m" "q" "e"))
              (should-not (lookup-key pi-command-map (kbd key)))))
        (pi-doom-mode -1)))))

;;; pi-pair-package-test.el ends here
