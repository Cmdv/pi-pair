;;; emacs-bridge-filter.el --- Requests arriving while an editor view yields -*- lexical-binding: t; -*-
(require 'ert)
(require 'pi-pair-bridge)

(defun pi-pair-test--frame (id)
  (let* ((text (encode-coding-string (json-serialize `((id . ,id))) 'utf-8 t))
         (size (length text)))
    (concat (unibyte-string 0 0 0 size) text)))

(ert-deftest pi-pair-bridge-filter-retains-bytes-arriving-during-dispatch ()
  ;; Preview/fontification/display functions may yield to process filters. A
  ;; partial next request must survive the return of the original dispatch.
  (let ((client (make-pipe-process :name "pair-filter-test" :noquery t)) received
        (second (pi-pair-test--frame 2)))
    (unwind-protect
        (cl-letf (((symbol-function 'pi-pair-bridge--receive)
                   (lambda (process message)
                     (let ((id (alist-get 'id message)))
                       (push id received)
                       (when (= id 1)
                         (pi-pair-bridge--filter process (substring second 0 6)))))))
          (pi-pair-bridge--filter client (pi-pair-test--frame 1))
          (should (equal (process-get client 'bytes) (substring second 0 6)))
          (pi-pair-bridge--filter client (substring second 6))
          (should (process-live-p client))
          (should (equal (reverse received) '(1 2))))
      (delete-process client))))

(ert-deftest pi-pair-bridge-filter-dispatches-reentrant-input-in-wire-order ()
  ;; The outer chunk already contains request 2 when handling request 1 yields.
  ;; Dispatching nested request 3 first would fail the monotonic-id guard for 2.
  (let ((client (make-pipe-process :name "pair-filter-order-test" :noquery t))
        received (depth 0) (max-depth 0))
    (unwind-protect
        (cl-letf (((symbol-function 'pi-pair-bridge--receive)
                   (lambda (process message)
                     (cl-incf depth)
                     (setq max-depth (max depth max-depth))
                     (let ((id (alist-get 'id message)))
                       (push id received)
                       (when (= id 1)
                         (pi-pair-bridge--filter process (pi-pair-test--frame 3))))
                     (cl-decf depth))))
          (pi-pair-bridge--filter client (concat (pi-pair-test--frame 1) (pi-pair-test--frame 2)))
          (should (= max-depth 1))
          (should (equal (reverse received) '(1 2 3)))
          (should (equal (process-get client 'bytes) (unibyte-string))))
      (delete-process client))))
