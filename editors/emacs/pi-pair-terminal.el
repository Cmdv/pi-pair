;;; pi-pair-terminal.el --- Pi in Ghostel with code views in Emacs -*- lexical-binding: t; -*-
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1") (ghostel "0.59.0"))
;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'project)
(require 'pi-pair-bridge)
(declare-function ghostel-exec "ghostel" (buffer program &optional args identity))
(declare-function ghostel--load-module "ghostel-module-install" (&optional prompt-user))
(declare-function evil-insert-state "evil-states" (&optional arg))
(declare-function which-key-add-keymap-based-replacements "which-key" (keymap key replacement &rest more))
(defvar doom-leader-key)
(defvar doom-leader-map)

(defgroup pi-pair-terminal nil "Terminal Pi with an Emacs code bridge." :group 'tools)
(defcustom pi-pair-command "pi" "Pi executable, not a shell command." :type 'string :group 'pi-pair-terminal)
(defcustom pi-pair-arguments nil "Arguments passed directly to the Pi executable." :type '(repeat string) :group 'pi-pair-terminal)
(defcustom pi-pair-leader-key nil
  "Leader in Pair navigation, in `kbd' notation.
Nil uses Doom's `doom-leader-key', or SPC outside Doom.  Never intercepts
text while composing or answering a Pi dialog."
  :type '(choice (const :tag "Doom leader or SPC" nil) string) :group 'pi-pair-terminal)
(defvar-local pi-pair-terminal--bridge nil)
(defvar-local pi-pair-terminal--source nil)
(defvar-local pi-pair-terminal--navigation nil)
(defvar-local pi-pair-terminal--keymaps nil)
(add-to-list 'emulation-mode-map-alists 'pi-pair-terminal--keymaps)

(defvar pi-pair-menu-map
  (let ((map (make-sparse-keymap "Pi Pair")))
    (define-key map (kbd "n") '(menu-item "pi-pair new" pi-pair))
    (define-key map (kbd "s") '(menu-item "pi-pair switch" pi-pair-switch))
    (define-key map (kbd "e") '(menu-item "Source editor" pi-pair-to-editor))
    map)
  "Pair launcher menu, available under the Emacs leader then π.")
(with-eval-after-load 'which-key
  (which-key-add-keymap-based-replacements pi-pair-menu-map
    "n" '("pi-pair new" . pi-pair)
    "s" '("pi-pair switch" . pi-pair-switch)))
(defvar pi-pair-terminal--fallback-leader (make-sparse-keymap))

(defun pi-pair-terminal--leader-map ()
  (let ((map (if (and (boundp 'doom-leader-map) (keymapp doom-leader-map))
                 doom-leader-map pi-pair-terminal--fallback-leader)))
    (define-key map (kbd "π") (cons "Pi Pair" pi-pair-menu-map))
    map))

(defun pi-pair-terminal--cursor (window &optional apply-now)
  "Hide Pair's window cursor, including on text terminals; release it on exit."
  (when (window-live-p window)
    (with-current-buffer (window-buffer window)
      (let ((hide (and pi-pair-terminal--navigation
                       (memq (bound-and-true-p ghostel--input-mode) '(semi-char char))
                       (or (not (bound-and-true-p evil-local-mode))
                           (memq (bound-and-true-p evil-state) '(insert emacs))))))
        (when (or (and hide (internal-show-cursor-p window))
                  (and (not hide) (window-parameter window 'pi-pair-hidden-cursor)))
          (if apply-now
              (progn
                (internal-show-cursor window (not hide))
                (set-window-parameter window 'pi-pair-hidden-cursor hide))
            ;; Cursor visibility changes are ignored during redisplay.
            (run-at-time 0 nil #'pi-pair-terminal--cursor window t)))))))
(add-hook 'pre-redisplay-functions #'pi-pair-terminal--cursor t)

(defun pi-pair-terminal--focus (navigation)
  "Apply the host leader and caret visibility for NAVIGATION."
  (setq pi-pair-terminal--navigation navigation)
  (if (not navigation) (setq pi-pair-terminal--keymaps nil)
    (let ((map (make-sparse-keymap))
          (key (or pi-pair-leader-key (and (boundp 'doom-leader-key) doom-leader-key) "SPC")))
      (define-key map (kbd key) (pi-pair-terminal--leader-map))
      (setq pi-pair-terminal--keymaps `((pi-pair-terminal--navigation . ,map)))))
  (dolist (window (get-buffer-window-list (current-buffer) nil t))
    (pi-pair-terminal--cursor window t)))
(add-hook 'pi-pair-bridge-focus-functions #'pi-pair-terminal--focus)
(pi-pair-terminal--leader-map)
(add-hook 'after-init-hook #'pi-pair-terminal--leader-map)

;;;###autoload
(defun pi-pair-switch ()
  "Switch to the sole Pair terminal, or choose among several, without starting Pi."
  (interactive)
  (let* ((buffers (cl-remove-if-not (lambda (buffer) (buffer-local-value 'pi-pair-terminal--bridge buffer)) (buffer-list)))
         (source (unless pi-pair-terminal--bridge (current-buffer))))
    (unless buffers (user-error "No Pair terminals; use the menu's n to start one"))
    (let ((buffer (if (cdr buffers)
                      (get-buffer (completing-read "Pair terminal: " (mapcar #'buffer-name buffers) nil t))
                    (car buffers))))
      (when source (with-current-buffer buffer (setq pi-pair-terminal--source source)))
      (pop-to-buffer buffer)
      (when (and (derived-mode-p 'ghostel-mode) (fboundp 'evil-insert-state)) (evil-insert-state)))))

;;;###autoload
(defun pi-pair-to-editor ()
  "Return from a Pair terminal to its source buffer, leaving Pi running."
  (interactive)
  (unless (buffer-live-p pi-pair-terminal--source) (user-error "The source buffer is no longer available"))
  (pop-to-buffer pi-pair-terminal--source))

(defun pi-pair-terminal--stop ()
  (pi-pair-terminal--focus nil)
  (pi-pair-bridge-stop pi-pair-terminal--bridge)
  (setq pi-pair-terminal--bridge nil))

(defun pi-pair-terminal--prepare-ghostel ()
  "Arrange Ghostel's native module before allocating Pair launch resources."
  (unless (and (require 'ghostel nil t) (fboundp 'ghostel-exec))
    (user-error "Install or update Ghostel to 0.59.0 or newer, then retry M-x pi-pair"))
  (unless (fboundp 'ghostel--new)
    (unless (fboundp 'module-load)
      (user-error "Ghostel needs Emacs with dynamic module support; use a module-enabled Emacs, then retry M-x pi-pair"))
    (unless (fboundp 'ghostel--load-module)
      (user-error "Update Ghostel to 0.59.0 or newer with native module setup support, then retry M-x pi-pair"))
    ;; This is Ghostel 0.59.0's own interactive setup path, also used by
    ;; `ghostel-exec'. It honours ghostel-module-auto-install and owns the
    ;; download/build, platform and version decisions. Never override it.
    (condition-case err
        (ghostel--load-module t)
      (error
       (user-error "Ghostel module setup failed: %s; fix Ghostel setup, then retry M-x pi-pair"
                   (error-message-string err))))
    (unless (fboundp 'ghostel--new)
      (user-error "Ghostel native module is not ready; run M-x ghostel-download-module or M-x ghostel-module-compile, then retry M-x pi-pair"))))

(defun pi-pair-terminal--environment (environment bridge)
  "ENVIRONMENT with BRIDGE's launch variables, as a fresh list."
  (with-temp-buffer
    (let ((process-environment (copy-sequence environment)))
      (setenv "PI_PAIR_EDITOR" nil)
      (setenv "PI_PAIR_BRIDGE_ENDPOINT" (pi-pair-bridge-endpoint bridge))
      (setenv "PI_PAIR_BRIDGE_TOKEN" (pi-pair-bridge-token bridge))
      process-environment)))

;;;###autoload
(defun pi-pair (&optional directory)
  "Launch Pi in a fresh Ghostel terminal for DIRECTORY or the current project.
With a prefix argument, choose the directory. Missing native modules use
Ghostel's setup before launch. Pair's UI and decisions stay in Pi; Emacs
only displays source, snapshots and unsaved-buffer state."
  (interactive (list (when current-prefix-arg (read-directory-name "Pair project: "))))
  (when (featurep 'pi-pair) (user-error "Remove the old pi.el Pair add-on and restart Emacs"))
  (unless (and (stringp pi-pair-command) (cl-every #'stringp pi-pair-arguments)) (user-error "Invalid Pi command or arguments"))
  (let* ((project (and (not directory) (project-current nil)))
         (root (or directory (and project (project-root project)) default-directory))
         (program (executable-find (substitute-in-file-name pi-pair-command)))
         ;; The caller's environment (it may be buffer-local, as direnv makes
         ;; it). Never let-bind it here: launching from a Pair terminal binds
         ;; that buffer's local value, which the new terminal cannot see.
         (environment (copy-sequence process-environment))
         (source (or pi-pair-terminal--source (current-buffer)))
         buffer bridge started)
    (when (file-remote-p root) (user-error "Pair needs a local project"))
    (setq root (file-name-as-directory (file-truename root)))
    (unless (file-directory-p root) (user-error "Pair root is not a directory"))
    (unless program (user-error "Cannot find Pi; set pi-pair-command to its executable path"))
    (pi-pair-terminal--prepare-ghostel)
    (unwind-protect
        (progn
          (setq buffer (generate-new-buffer (format "*Pair %s*" (file-name-nondirectory (directory-file-name root)))))
          (setq bridge (pi-pair-bridge-start root buffer))
          (setq environment (pi-pair-terminal--environment environment bridge))
          (with-current-buffer buffer (setq default-directory root))
          (pop-to-buffer buffer)
          (with-current-buffer buffer
            (let ((process-environment environment))
              (ghostel-exec buffer program (cons "--pair" pi-pair-arguments) `((kind . pi-pair) (root . ,root)))))
          (with-current-buffer buffer
            (setq-local pi-pair-terminal--bridge bridge)
            (setq-local pi-pair-terminal--source source)
            (setq-local process-environment environment)
            (add-hook 'kill-buffer-hook #'pi-pair-terminal--stop nil t))
          (setq started t)
          buffer)
      (unless started
        (pi-pair-bridge-stop bridge)
        (when (buffer-live-p buffer) (kill-buffer buffer))))))

(provide 'pi-pair-terminal)
;;; pi-pair-terminal.el ends here
