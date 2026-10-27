;;; pi-pair-terminal.el --- Pi in Ghostel with code views in Emacs -*- lexical-binding: t; -*-
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1") (ghostel "0.59.0"))
;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'project)
(require 'pi-pair-bridge)
(declare-function ghostel-exec "ghostel" (buffer program &optional args identity))

(defgroup pi-pair-terminal nil "Terminal Pi with an Emacs code bridge." :group 'tools)
(defcustom pi-pair-command "pi" "Pi executable, not a shell command." :type 'string :group 'pi-pair-terminal)
(defcustom pi-pair-arguments nil "Arguments passed directly to the Pi executable." :type '(repeat string) :group 'pi-pair-terminal)
(defvar-local pi-pair-terminal--bridge nil)

(defun pi-pair-terminal--stop ()
  (pi-pair-bridge-stop pi-pair-terminal--bridge)
  (setq pi-pair-terminal--bridge nil))

;;;###autoload
(defun pi-pair (&optional directory)
  "Launch Pi in a fresh Ghostel terminal for DIRECTORY or the current project.
With a prefix argument, choose the directory. Pair's UI and decisions stay
in Pi; Emacs only displays source, snapshots and unsaved-buffer state."
  (interactive (list (when current-prefix-arg (read-directory-name "Pair project: "))))
  (require 'ghostel)
  (unless (fboundp 'ghostel-exec) (user-error "Update Ghostel to 0.59.0 or newer"))
  (when (featurep 'pi-pair) (user-error "Remove the old pi.el Pair add-on and restart Emacs"))
  (unless (and (stringp pi-pair-command) (cl-every #'stringp pi-pair-arguments)) (user-error "Invalid Pi command or arguments"))
  (let* ((project (and (not directory) (project-current nil)))
         (root (file-name-as-directory (file-truename (or directory (and project (project-root project)) default-directory))))
         (program (executable-find (substitute-in-file-name pi-pair-command)))
         (process-environment (copy-sequence process-environment))
         (buffer (generate-new-buffer (format "*Pair %s*" (file-name-nondirectory (directory-file-name root)))))
         bridge started)
    (unwind-protect
        (progn
          (unless program (user-error "Cannot find Pi; set pi-pair-command to its executable path"))
          (setq bridge (pi-pair-bridge-start root buffer))
          (setenv "PI_PAIR_EDITOR" nil)
          (setenv "PI_PAIR_BRIDGE_ENDPOINT" (pi-pair-bridge-endpoint bridge))
          (setenv "PI_PAIR_BRIDGE_TOKEN" (pi-pair-bridge-token bridge))
          (with-current-buffer buffer (setq default-directory root))
          (pop-to-buffer buffer)
          (ghostel-exec buffer program (cons "--pair" pi-pair-arguments) `((kind . pi-pair) (root . ,root)))
          (with-current-buffer buffer
            (setq-local pi-pair-terminal--bridge bridge)
            (setq-local process-environment (copy-sequence process-environment))
            (add-hook 'kill-buffer-hook #'pi-pair-terminal--stop nil t))
          (setq started t)
          buffer)
      (unless started
        (pi-pair-bridge-stop bridge)
        (when (buffer-live-p buffer) (kill-buffer buffer))))))

(provide 'pi-pair-terminal)
;;; pi-pair-terminal.el ends here
