;;; pi-pair-test-helpers.el --- Explicit Pair test fixtures -*- lexical-binding: t; -*-

(require 'pi-pair)
(require 'pi-test-helpers)

(defmacro pi-pair-test--with-session (&rest body)
  "Run BODY in a native session explicitly opted into Pair, including peers."
  (declare (indent 0))
  `(let ((pi-chat-created-hook (cons #'pi-pair--enable pi-chat-created-hook)))
     (pi-test--with-session ,@body)))

(defun pi-test--adapter (session method args)
  "Send a pi adapter METHOD request with ARGS and return its decoded reply."
  (let ((id (format "adapter-%s" method)))
    (pi-test--feed session
                   `((type . "extension_ui_request") (id . ,id) (method . "input")
                     (title . ,(format "pi-pair:v2:%s" method))
                     (placeholder . ,(json-encode args))))
    (should (equal (caar pi-test--responses) id))
    (pi-rpc-parse (alist-get 'value (cdar pi-test--responses)))))

(defmacro pi-test--with-notes (&rest body)
  "Run BODY in an opted-in source fixture with echo-only note rendering."
  (declare (indent 0))
  `(let ((pi-chat-created-hook (cons #'pi-pair--enable pi-chat-created-hook)))
     (pi-test--with-source
       (unwind-protect
           (cl-letf (((symbol-function 'pi--note-tip) #'ignore)
                     ((symbol-function 'pi--note-inline) #'ignore)
                     ((symbol-function 'pi-pair--note-action)
                      (lambda (session args)
                        (when (equal (alist-get 'phase args) "dismiss")
                          (when-let ((note (gethash (alist-get 'note args) (pi-pair-annotations session))))
                            (pi--note-delete note)))
                        '((ok . t) (token . "fixture-token")))))
             ,@body)
         (pi--note-hide)))))

(defun pi-test--note (session id start end &optional path)
  "Add a note with ID at START..END in PATH and return its overlay."
  (pi--annotate session `((id . ,id) (path . ,(or path "code.txt"))
                         (start_line . ,start) (end_line . ,end)
                         (note . ,id) (kind . "note")))
  (gethash id (pi-pair-annotations session)))

(provide 'pi-pair-test-helpers)
;;; pi-pair-test-helpers.el ends here
