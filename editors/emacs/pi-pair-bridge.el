;;; pi-pair-bridge.el --- Authenticated editor connection for terminal Pi -*- lexical-binding: t; -*-

;; SPDX-License-Identifier: GPL-3.0-or-later

(require 'cl-lib)
(require 'json)
(require 'pi-pair-code)

(cl-defstruct (pi-pair-bridge (:constructor pi-pair-bridge--make))
  root token terminal server clients active)

(defconst pi-pair-bridge--limit (* 1024 1024))
(defconst pi-pair-bridge--capabilities ["buffer_state" "open" "open_location" "show" "clear" "diff" "diff_close" "pair_focus"])
(defvar pi-pair-bridge-focus-functions nil
  "Functions called in the owning terminal with non-nil for Pair navigation.")

(defalias 'pi-pair-bridge--object-p #'pi-pair-code--keys)
(defalias 'pi-pair-bridge--get #'pi-pair-code--get)
(defun pi-pair-bridge--id-p (id)
  (and (integerp id) (> id 0) (<= id 9007199254740991)))

(defun pi-pair-bridge--send (client message)
  (when (process-live-p client)
    (let* ((text (encode-coding-string (json-serialize message :null-object nil :false-object :json-false) 'utf-8 t))
           (size (length text)))
      (when (> size pi-pair-bridge--limit) (error "Bridge reply exceeds 1 MiB"))
      (process-send-string client (concat (unibyte-string (logand (ash size -24) 255)
                                                        (logand (ash size -16) 255)
                                                        (logand (ash size -8) 255)
                                                        (logand size 255)) text)))))

(defun pi-pair-bridge--reply (client id result)
  (pi-pair-bridge--send client `((type . "response") (session . ,(process-get client 'session)) (id . ,id) (result . ,result))))

(defun pi-pair-bridge--reset-code (bridge)
  (when (buffer-live-p (pi-pair-bridge-terminal bridge))
    (with-current-buffer (pi-pair-bridge-terminal bridge)
      (run-hook-with-args 'pi-pair-bridge-focus-functions nil)
      (pi-pair-code-reset))))

(defun pi-pair-bridge--closed (client _event)
  (unless (process-live-p client)
    (when-let ((timer (process-get client 'timer))) (cancel-timer timer))
    (when-let ((bridge (process-get client 'bridge)))
      (setf (pi-pair-bridge-clients bridge) (delq client (pi-pair-bridge-clients bridge)))
      (when (eq client (pi-pair-bridge-active bridge))
        (setf (pi-pair-bridge-active bridge) nil)
        (pi-pair-bridge--reset-code bridge)))))

(defun pi-pair-bridge--token-p (expected actual)
  (and (stringp actual) (= (length actual) 64)
       (let ((difference 0))
         (dotimes (i 64) (setq difference (logior difference (logxor (aref expected i) (aref actual i)))))
         (= difference 0))))

(defun pi-pair-bridge--hello (client message)
  (let* ((bridge (process-get client 'bridge))
         (session (pi-pair-bridge--get message 'session))
         (root (pi-pair-bridge--get message 'root)))
    (unless (and (pi-pair-bridge--object-p message '(type version token session root))
                 (equal (pi-pair-bridge--get message 'type) "hello")
                 (eq (pi-pair-bridge--get message 'version) 1)
                 (pi-pair-bridge--token-p (pi-pair-bridge-token bridge) (pi-pair-bridge--get message 'token))
                 (stringp session) (string-match-p "\\`[a-f0-9-]\\{36\\}\\'" session)
                 (stringp root) (file-name-absolute-p root) (not (file-remote-p root)))
      (error "Invalid bridge authentication"))
    (setq root (file-name-as-directory (file-truename root)))
    (unless (and (file-directory-p root)
                 (or (equal root (pi-pair-bridge-root bridge)) (file-in-directory-p root (pi-pair-bridge-root bridge))))
      (error "Bridge root is outside this launch"))
    (when-let ((active (pi-pair-bridge-active bridge)))
      (when (equal session (process-get active 'session)) (error "Duplicate bridge session"))
      (delete-process active))
    (pi-pair-bridge--reset-code bridge)
    (setf (pi-pair-bridge-active bridge) client)
    (process-put client 'session session)
    (process-put client 'root root)
    (process-put client 'sequence 0)
    (cancel-timer (process-get client 'timer))
    (process-put client 'timer nil)
    (pi-pair-bridge--send client `((type . "ready") (session . ,session)))))

(defun pi-pair-bridge--receive (client message)
  (if (not (process-get client 'session)) (pi-pair-bridge--hello client message)
    (unless (and (equal (pi-pair-bridge--get message 'session) (process-get client 'session))
                 (pi-pair-bridge--id-p (pi-pair-bridge--get message 'id)))
      (error "Invalid bridge session"))
    (cond
     ((equal (pi-pair-bridge--get message 'type) "cancel")
      (unless (pi-pair-bridge--object-p message '(type session id)) (error "Invalid cancellation")))
     ((equal (pi-pair-bridge--get message 'type) "request")
      (let ((id (pi-pair-bridge--get message 'id)) (method (pi-pair-bridge--get message 'method))
            (args (pi-pair-bridge--get message 'args)))
        (unless (and (pi-pair-bridge--object-p message '(type session id method args))
                     (stringp method) (> id (process-get client 'sequence)))
          (error "Invalid bridge request"))
        (process-put client 'sequence id)
        (condition-case err
            (pi-pair-bridge--reply
             client id
             (if (equal method "handshake")
                 (progn
                   (unless (and (pi-pair-bridge--object-p args '(version coreVersion))
                                (eq (pi-pair-bridge--get args 'version) 1)
                                (stringp (pi-pair-bridge--get args 'coreVersion))
                                (> (length (pi-pair-bridge--get args 'coreVersion)) 0))
                     (error "Invalid handshake"))
                   (process-put client 'handshake t)
                   `((version . 1) (editor . "emacs") (capabilities . ,(if (fboundp 'pi-pair-terminal--project-prepare)
                                                                           (vconcat pi-pair-bridge--capabilities ["project_prepare" "project_cancel"])
                                                                         pi-pair-bridge--capabilities))))
               (unless (process-get client 'handshake) (error "Handshake required"))
               (unless (or (member method (append pi-pair-bridge--capabilities nil))
                           (and (fboundp 'pi-pair-terminal--project-prepare) (member method '("project_prepare" "project_cancel"))))
                 (error "Unsupported editor method"))
               (let ((bridge (process-get client 'bridge)))
                 (unless (buffer-live-p (pi-pair-bridge-terminal bridge)) (error "Terminal closed"))
                 (with-current-buffer (pi-pair-bridge-terminal bridge)
                   (if (member method '("project_prepare" "project_cancel"))
                       (pi-pair-terminal--project-request method args)
                     (if (equal method "pair_focus")
                       (let ((navigation (pi-pair-bridge--get args 'navigation)))
                         (unless (and (pi-pair-bridge--object-p args '(navigation))
                                      (memq navigation '(t :json-false)))
                           (error "Invalid Pair focus state"))
                         (run-hook-with-args 'pi-pair-bridge-focus-functions (eq navigation t))
                         '((ok . t)))
                     (pi-pair-code-call (process-get client 'root) method args)))))))
          (error (pi-pair-bridge--reply client id `((ok . :json-false) (error . ,(error-message-string err))))))))
     (t (error "Invalid bridge message")))))

(defun pi-pair-bridge--filter (client bytes)
  (condition-case nil
      (progn
        ;; Preview/display code can yield to this filter. Append immediately,
        ;; but let only the outer invocation dispatch requests, in wire order.
        (process-put client 'bytes (concat (or (process-get client 'bytes) (unibyte-string)) bytes))
        (unless (process-get client 'dispatching)
          (process-put client 'dispatching t)
          (unwind-protect
              (let (incomplete)
                (while (and (process-live-p client) (not incomplete)
                            (>= (length (process-get client 'bytes)) 4))
                  (let* ((pending (process-get client 'bytes))
                         (size (+ (ash (aref pending 0) 24) (ash (aref pending 1) 16)
                                  (ash (aref pending 2) 8) (aref pending 3))))
                    (unless (and (> size 0) (<= size pi-pair-bridge--limit)) (error "Invalid frame size"))
                    (if (< (length pending) (+ size 4))
                        (setq incomplete t)
                      (let* ((raw (substring pending 4 (+ 4 size)))
                             (text (decode-coding-string raw 'utf-8 t)))
                        (unless (equal raw (encode-coding-string text 'utf-8 t)) (error "Invalid UTF-8"))
                        ;; Commit consumption before dispatch; never overwrite
                        ;; bytes appended by a nested filter with stale leftovers.
                        (process-put client 'bytes (substring pending (+ size 4)))
                        (pi-pair-bridge--receive client (json-parse-string text :object-type 'alist :array-type 'array
                                                                         :null-object nil :false-object :json-false)))))))
            (process-put client 'dispatching nil))))
    (error (delete-process client))))

(defun pi-pair-bridge-start (root terminal)
  "Listen on loopback for one Pi launch in TERMINAL under ROOT."
  (when (file-remote-p root) (user-error "Pair needs a local project"))
  (setq root (file-name-as-directory (file-truename root)))
  (unless (file-directory-p root) (user-error "Pair root is not a directory"))
  (let* ((token (with-temp-buffer
                  (set-buffer-multibyte nil)
                  (insert-file-contents-literally "/dev/urandom" nil nil 32)
                  (unless (= (buffer-size) 32) (error "Cannot obtain a secure bridge token"))
                  (mapconcat (lambda (byte) (format "%02x" byte)) (buffer-string) "")))
         (bridge (pi-pair-bridge--make :root root :terminal terminal :token token)))
    (setf (pi-pair-bridge-server bridge)
          (make-network-process
           :name "pi-pair-listener" :server t :host "127.0.0.1" :service t :family 'ipv4 :noquery t :coding 'binary
           ;; Accepted clients inherit these; a server filter prevents Emacs
           ;; from allocating an unused buffer for every connection.
           :filter #'pi-pair-bridge--filter :sentinel #'pi-pair-bridge--closed
           :log (lambda (_server client _message)
                  (if (>= (length (pi-pair-bridge-clients bridge)) 16) (delete-process client)
                    (push client (pi-pair-bridge-clients bridge))
                    (process-put client 'bridge bridge)
                    (process-put client 'timer (run-at-time 5 nil (lambda () (when (process-live-p client) (delete-process client)))))
                    (set-process-coding-system client 'binary 'binary)
                    (set-process-query-on-exit-flag client nil)))))
    bridge))

(defun pi-pair-bridge-endpoint (bridge)
  (format "127.0.0.1:%s" (process-contact (pi-pair-bridge-server bridge) :service)))

(defun pi-pair-bridge-stop (bridge)
  "Retire this launch only, including its previews and pending authentication."
  (when bridge
    (dolist (client (copy-sequence (pi-pair-bridge-clients bridge))) (when (process-live-p client) (delete-process client)))
    (when (process-live-p (pi-pair-bridge-server bridge)) (delete-process (pi-pair-bridge-server bridge)))
    (pi-pair-bridge--reset-code bridge)))

(provide 'pi-pair-bridge)
;;; pi-pair-bridge.el ends here
