;;; pi-pair-terminal.el --- Pi in Ghostel with code views in Emacs -*- lexical-binding: t; -*-
;; Version: 0.1.1
;; Package-Requires: ((emacs "29.1") (ghostel "0.59.0"))
;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'project)
(require 'pi-pair-bridge)
(declare-function ghostel-exec "ghostel" (buffer program &optional args identity))
(declare-function ghostel--load-module "ghostel-module-install" (&optional prompt-user))
(declare-function evil-emacs-state "evil-states" (&optional arg))
(declare-function evil-ghostel-mode "evil-ghostel" (&optional arg))
(declare-function which-key-add-keymap-based-replacements "which-key" (keymap key replacement &rest more))
(defvar doom-leader-key)
(defvar doom-leader-map)

(defgroup pi-pair-terminal nil "Terminal Pi with an Emacs code bridge." :group 'tools)
(defcustom pi-pair-command "pi" "Pi executable, not a shell command." :type 'string :group 'pi-pair-terminal)
(defcustom pi-pair-arguments nil "Arguments passed directly to the Pi executable." :type '(repeat string) :group 'pi-pair-terminal)
(defcustom pi-pair-window-side 'right
  "Side of the frame used by Pair terminals.
Top and bottom place Pair above or below the editor.  Applies to both
`pi-pair' and `pi-pair-switch', independently of popup display rules."
  :type '(choice (const left) (const right)
                 (const :tag "Above" top) (const :tag "Below" bottom))
  :group 'pi-pair-terminal)
(defcustom pi-pair-window-size 0.45
  "Pair window width (left/right) or height (top/bottom).
A float between 0 and 1 is a fraction of the frame.  A positive integer
is a number of columns or lines.  Emacs minimum window sizes still apply."
  :type '(choice (float :tag "Frame fraction") (integer :tag "Columns or lines"))
  :group 'pi-pair-terminal)
(defcustom pi-pair-leader-key nil
  "Leader in Pair navigation, in `kbd' notation.
Nil uses Doom's `doom-leader-key', or SPC outside Doom.  Never intercepts
text while composing or answering a Pi dialog."
  :type '(choice (const :tag "Doom leader or SPC" nil) string) :group 'pi-pair-terminal)
(defvar-local pi-pair-terminal--bridge nil)
(defvar-local pi-pair-terminal--source nil)
(defvar-local pi-pair-terminal--navigation nil)
(defvar-local pi-pair-terminal--keymaps nil)
(defvar-local pi-pair-terminal--handoff nil)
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

(defvar pi-pair-terminal--numbered nil
  "The function that last turned line numbers on in a Pair terminal, for diagnosis.")

(defun pi-pair-terminal--caller ()
  "The innermost ordinary function in the backtrace that is not this guard or a mode wrapper."
  (let (found)
    (mapbacktrace
     (lambda (_evald function _args _flags)
       (when (and (not found) (symbolp function) (fboundp function)
                  (not (special-form-p function)) (not (macrop function))
                  (not (string-prefix-p "pi-pair-terminal--" (symbol-name function)))
                  (not (memq function '(mapbacktrace display-line-numbers-mode display-line-numbers--turn-on
                                        set set-default funcall apply run-hooks run-mode-hooks
                                        run-hook-with-args run-hook-with-args-until-success
                                        run-hook-with-args-until-failure byte-code))))
         (setq found function))))
    found))

(defun pi-pair-terminal--no-line-numbers (_symbol value operation where)
  "Keep line numbers out of a Pair terminal.
Pi draws for the window's full width, so a number column pushes every
row past the edge.  Undo the change right after it is made, and say
once which function made it."
  (when (and value (eq operation 'set) (buffer-live-p where)
             (buffer-local-value 'pi-pair-terminal--bridge where))
    (unless pi-pair-terminal--numbered
      (setq pi-pair-terminal--numbered (or (pi-pair-terminal--caller) 'unknown))
      (message "Pi Pair: kept line numbers off in the Pair terminal (turned on by %s)" pi-pair-terminal--numbered))
    (run-at-time 0 nil #'pi-pair-terminal--number-off where)))

(defun pi-pair-terminal--number-off (buffer)
  (when (buffer-live-p buffer)
    (with-current-buffer buffer
      (when (bound-and-true-p display-line-numbers-mode) (display-line-numbers-mode -1))
      (setq-local display-line-numbers nil))))
(add-variable-watcher 'display-line-numbers #'pi-pair-terminal--no-line-numbers)

(pi-pair-terminal--leader-map)
(add-hook 'after-init-hook #'pi-pair-terminal--leader-map)

(defun pi-pair-terminal--evil-emacs-state ()
  "Let Pi handle terminal keys, not Evil's Ghostel shell integration."
  (when (derived-mode-p 'ghostel-mode)
    ;; Evil-Ghostel is for editing a shell prompt.  Its state-entry hook
    ;; assumes Ghostel already has a cursor position, which may be nil when
    ;; Pair first enters Emacs state after launching the terminal.
    (when (bound-and-true-p evil-ghostel-mode) (evil-ghostel-mode -1))
    (when (fboundp 'evil-emacs-state) (evil-emacs-state))))

(defun pi-pair-terminal--display (buffer)
  "Select BUFFER on `pi-pair-window-side' at `pi-pair-window-size'."
  (unless (memq pi-pair-window-side '(left right top bottom))
    (user-error "Invalid pi-pair-window-side; use left, right, top or bottom"))
  (unless (or (and (integerp pi-pair-window-size) (> pi-pair-window-size 0))
              (and (floatp pi-pair-window-size) (> pi-pair-window-size 0)
                   (< pi-pair-window-size 1)))
    (user-error "Invalid pi-pair-window-size; use a positive integer or a fraction between 0 and 1"))
  ;; Move an existing popup when the user changes sides, without killing Pi.
  (dolist (window (get-buffer-window-list buffer nil (selected-frame)))
    (when (and (window-parameter window 'window-side)
               (not (eq (window-parameter window 'window-side) pi-pair-window-side)))
      (delete-window window)))
  ;; An overriding action takes precedence over Doom's bottom-popup rules.
  (let ((display-buffer-overriding-action
         `((display-buffer-in-side-window)
           (side . ,pi-pair-window-side) (slot . 0)
           (,(if (memq pi-pair-window-side '(left right)) 'window-width 'window-height)
            . ,pi-pair-window-size))))
    (pop-to-buffer buffer)))

;;;###autoload
(defun pi-pair-switch (&optional preserve-window)
  "Switch to the sole Pair terminal, or choose among several, without starting Pi.
With PRESERVE-WINDOW, select an already visible terminal without changing its layout."
  (interactive)
  (let* ((buffers (cl-remove-if-not (lambda (buffer) (buffer-local-value 'pi-pair-terminal--bridge buffer)) (buffer-list)))
         (source (unless pi-pair-terminal--bridge (current-buffer))))
    (unless buffers (user-error "No Pair terminals; use the menu's n to start one"))
    (let ((buffer (if (cdr buffers)
                      (get-buffer (completing-read "Pair terminal: " (mapcar #'buffer-name buffers) nil t))
                    (car buffers))))
      (when source (with-current-buffer buffer (setq pi-pair-terminal--source source)))
      (let ((window (and preserve-window (get-buffer-window buffer (selected-frame)))))
        (if window (select-window window) (pi-pair-terminal--display buffer)))
      (pi-pair-terminal--evil-emacs-state))))

;;;###autoload
(defun pi-pair-to-editor ()
  "Return from a Pair terminal to its source buffer, leaving Pi running."
  (interactive)
  (unless (buffer-live-p pi-pair-terminal--source) (user-error "The source buffer is no longer available"))
  (let ((window (get-buffer-window pi-pair-terminal--source (selected-frame))))
    (if window (select-window window) (pop-to-buffer pi-pair-terminal--source))))

;;;###autoload
(defun pi-pair-toggle ()
  "Toggle between a Pair terminal and its source buffer without starting Pi.
Keep visible windows at their current sizes and positions.
From another buffer, switch to the sole Pair terminal or choose among several."
  (interactive)
  (if pi-pair-terminal--bridge
      (pi-pair-to-editor)
    (pi-pair-switch t)))

;; Match VS Code's macOS shortcut: Command is Super and Option is Meta.
(global-set-key (kbd "s-M-p") #'pi-pair-toggle)

(defun pi-pair-terminal--project-launch (directory &optional handoff origin)
  "Launch DIRECTORY after the old terminal exits, retaining HANDOFF on failure."
  (condition-case err
      (pi-pair directory)
    (error
     (when (buffer-live-p origin)
       (with-current-buffer origin (setq pi-pair-terminal--handoff handoff)))
     (when (yes-or-no-p (format "Pi Pair could not open %s: %s. Retry? " directory (error-message-string err)))
       (when (buffer-live-p origin) (with-current-buffer origin (setq pi-pair-terminal--handoff nil)))
       (pi-pair-terminal--project-launch directory handoff origin)))))

(defun pi-pair-terminal--project-exited (buffer _event)
  "Launch an unexpired handoff only when its own Ghostel process exits."
  (when (buffer-live-p buffer)
    (with-current-buffer buffer
      (let ((handoff pi-pair-terminal--handoff))
        (when handoff
          (if (< (float-time) (nth 2 handoff))
              (progn
                (setq pi-pair-terminal--handoff nil)
                (run-at-time 0 nil #'pi-pair-terminal--project-launch (nth 1 handoff) handoff buffer))
            (message "Pi Pair project switch expired")))))))

(defun pi-pair-terminal--project-prepare (id directory)
  "Preflight and arm a one-shot launch in DIRECTORY for this terminal."
  (unless (and (stringp id) (string-match-p "\\`[a-f0-9-]\\{36\\}\\'" id)
               (stringp directory) (file-name-absolute-p directory) (not (file-remote-p directory)))
    (error "Invalid project handoff"))
  (let ((root (file-truename directory)))
    (unless (and (file-directory-p root) (equal (directory-file-name root) (directory-file-name directory)))
      (error "Project directory is unavailable or changed"))
    (unless (executable-find (substitute-in-file-name pi-pair-command)) (error "Cannot find Pi executable"))
    (unless (and (featurep 'ghostel) (fboundp 'ghostel-exec)) (error "Ghostel is unavailable"))
    (setq pi-pair-terminal--handoff (list id root (+ (float-time) 60)))
    (add-hook 'ghostel-exit-functions #'pi-pair-terminal--project-exited nil t)))

(defun pi-pair-terminal--project-request (method args)
  (let ((id (pi-pair-bridge--get args 'id)))
    (cond
     ((equal method "project_prepare")
      (unless (pi-pair-bridge--object-p args '(id directory)) (error "Invalid project handoff"))
      (pi-pair-terminal--project-prepare id (pi-pair-bridge--get args 'directory))
      '((ok . t)))
     (t
      (unless (and (pi-pair-bridge--object-p args '(id)) (stringp id)) (error "Invalid project cancellation"))
      (when (equal id (car-safe pi-pair-terminal--handoff)) (setq pi-pair-terminal--handoff nil))
      '((ok . t))))))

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
          (with-current-buffer buffer
            (setq default-directory root))
          (pi-pair-terminal--display buffer)
          (with-current-buffer buffer
            (let ((process-environment environment))
              (ghostel-exec buffer program (cons "--pair" pi-pair-arguments) `((kind . pi-pair) (root . ,root)))))
          (with-current-buffer buffer
            (setq-local pi-pair-terminal--bridge bridge)
            (setq-local pi-pair-terminal--source source)
            (setq-local process-environment environment)
            ;; A buffer-local value also shields the terminal from a global one.
            (setq-local display-line-numbers nil)
            ;; Point only follows Pi's hidden cursor, so the mode line's line and column say nothing.
            (setq-local line-number-mode nil)
            (setq-local column-number-mode nil)
            (add-hook 'kill-buffer-hook #'pi-pair-terminal--stop nil t)
            ;; Forward keys (including ESC) to Pi, with the leader caught by
            ;; the emulation map.  The Evil-Ghostel shell integration must not
            ;; intercept them or inspect Ghostel's still-unset cursor position.
            (pi-pair-terminal--evil-emacs-state))
          (setq started t)
          buffer)
      (unless started
        (pi-pair-bridge-stop bridge)
        (when (buffer-live-p buffer) (kill-buffer buffer))))))

(provide 'pi-pair-terminal)
;;; pi-pair-terminal.el ends here
