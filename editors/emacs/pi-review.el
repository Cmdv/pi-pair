;;; pi-review.el --- Aligned, read-only change previews for pi -*- lexical-binding: t; -*-

;; SPDX-License-Identifier: GPL-3.0-or-later

;;; Commentary:
;; Adapted from pi.el's standalone reviewer; no frontend dependency.
;; Compare a current file with a proposed full-file snapshot.  Spacer rows exist
;; only in disposable preview buffers.  This does not apply changes or approve tools.

;;; Code:
(require 'cl-lib)
(require 'diff-mode)
(require 'subr-x)
(require 'color)
(require 'face-remap)

(defcustom pi-review-highlight-opacity 0.25
  "Fraction of the theme's diff colour blended into the default background.
Zero uses the normal background; one uses the full diff colour.
This simulates transparency; it does not change syntax foreground colours.
Themes without a `diff-added' background fall back to the bright `success'
foreground as the tint, so the default is kept low enough that comment-coloured
text stays readable on it.  Changes take effect in newly opened previews."
  :type 'float
  :group 'diff)

(defface pi-review-added
  '((t :extend t))
  "Background for proposed changed lines; preserves syntax foregrounds."
  :group 'diff)
(defface pi-review-removed
  '((t :extend t))
  "Background for current changed lines; preserves syntax foregrounds."
  :group 'diff)

(defun pi-review--rgb (colour)
  "Resolve COLOUR to RGB, or nil for unspecified terminal colours."
  (when (stringp colour)
    (ignore-errors (color-name-to-rgb colour))))

(defun pi-review--blend (foreground background opacity)
  "Blend RGB FOREGROUND over RGB BACKGROUND at OPACITY."
  (apply #'color-rgb-to-hex
         (append (cl-mapcar (lambda (fg bg)
                             (+ (* opacity fg) (* (- 1.0 opacity) bg)))
                           foreground background)
                 '(2))))

(defun pi-review--theme-highlights ()
  "Use theme-derived backgrounds for highlights in this preview buffer."
  (let ((base (pi-review--rgb (face-background 'default nil t)))
        (opacity (max 0.0 (min 1.0 pi-review-highlight-opacity))))
    (dolist (spec '((pi-review-added diff-added success)
                    (pi-review-removed diff-removed error)))
      (let ((tint (or (pi-review--rgb (face-background (nth 1 spec) nil nil))
                      (pi-review--rgb (face-foreground (nth 2 spec) nil t)))))
        ;; If a terminal reports no usable default colour, don't guess one.
        (when (and base tint)
          (face-remap-add-relative (car spec)
                                   :background (pi-review--blend tint base opacity)
                                   :extend t))))))

(cl-defstruct pi-review--session buffers windows origins settle-timer)
(defvar-local pi-review--session nil)
(defvar pi-review--scrolling nil)

;; Preserve syntax highlighting when splitting preview text.
(defun pi-review--lines (text)
  "Split TEXT into actual source lines, preserving text properties."
  (if (string-empty-p text) nil
    (let ((lines (split-string text "\n" nil)))
      (if (string-suffix-p "\n" text) (butlast lines) lines))))

(defun pi-review--hunks (old new)
  "Return zero-based (OLD-START OLD-COUNT NEW-START NEW-COUNT) hunks."
  (let ((a (make-temp-file "pi-review-old-"))
        (b (make-temp-file "pi-review-new-")))
    (unwind-protect
        (let ((coding-system-for-write 'utf-8-unix)
              (coding-system-for-read 'utf-8-unix))
          (write-region old nil a nil 'silent)
          (write-region new nil b nil 'silent)
          (with-temp-buffer
            (let ((status (call-process "diff" nil t nil "-U0" a b)) hunks)
              (unless (memq status '(0 1))
                (error "Cannot generate preview: %s" (buffer-string)))
              (goto-char (point-min))
              (while (re-search-forward
                      "^@@ -\\([0-9]+\\)\\(?:,\\([0-9]+\\)\\)? +\\+\\([0-9]+\\)\\(?:,\\([0-9]+\\)\\)? @@" nil t)
                (let* ((os (string-to-number (match-string 1)))
                       (oc (if (match-string 2) (string-to-number (match-string 2)) 1))
                       (ns (string-to-number (match-string 3)))
                       (nc (if (match-string 4) (string-to-number (match-string 4)) 1)))
                  (push (list (if (zerop oc) os (1- os)) oc
                              (if (zerop nc) ns (1- ns)) nc) hunks)))
              (nreverse hunks))))
      (delete-file a)
      (delete-file b))))

(defun pi-review--rows (old new hunks)
  "Align OLD and NEW line lists using HUNKS.
Each row is (OLD-LINE-NUMBER NEW-LINE-NUMBER CHANGED); nil means spacer."
  (let ((oi 0) (ni 0) (old-count (length old)) (new-count (length new)) rows)
    (dolist (hunk hunks)
      (pcase-let ((`(,os ,oc ,ns ,nc) hunk))
        (while (< oi os)
          (push (list (cl-incf oi) (cl-incf ni) nil) rows))
        (unless (= ni ns) (error "Inconsistent diff alignment"))
        (dotimes (i (max oc nc))
          (push (list (when (< i oc) (+ oi i 1))
                      (when (< i nc) (+ ni i 1)) t) rows))
        (cl-incf oi oc)
        (cl-incf ni nc)))
    (while (< oi old-count)
      (push (list (cl-incf oi) (cl-incf ni) nil) rows))
    (unless (= ni new-count) (error "Incomplete diff alignment"))
    (nreverse rows)))

(defvar-local pi-review--source nil)
(defvar-local pi-review--source-positions nil)

(defun pi-review--source-buffer (file text)
  "Keep pristine TEXT for on-demand syntax colouring, without visiting FILE."
  (let ((buffer (generate-new-buffer " *pi review syntax*")))
    (condition-case err
        (with-current-buffer buffer
          (insert text)
          (let ((buffer-file-name file)
                (enable-local-variables nil)
                (enable-local-eval nil))
            (delay-mode-hooks (set-auto-mode)))
          (setq buffer-read-only t)
          (set-buffer-modified-p nil)
          buffer)
      (error (kill-buffer buffer) (signal (car err) (cdr err))))))

(defun pi-review--dispose-source ()
  "Release only this preview's private syntax buffer."
  (when (buffer-live-p pi-review--source) (kill-buffer pi-review--source)))

(defun pi-review--fontify-visible (window)
  "Colour newly visible rows from the pristine snapshot, never spacer text.
Full snapshots remain available; opening does not fontify both entire files."
  (with-current-buffer (window-buffer window)
    (when (buffer-live-p pi-review--source)
      (let ((source pi-review--source) spans)
        (save-excursion
          (goto-char (window-start window))
          (dotimes (_ (+ 2 (window-body-height window)))
            (when (< (point) (point-max))
              (let ((start (point)) (number (get-text-property (point) 'pi-review-source-line)))
                (forward-line 1)
                (when (and number (not (get-text-property start 'pi-review-fontified)))
                  (push (list start (point) (aref pi-review--source-positions (1- number))
                              (aref pi-review--source-positions number)) spans))))))
        (when spans
          (setq spans (nreverse spans))
          (with-current-buffer source
            (font-lock-ensure (nth 2 (car spans)) (nth 3 (car (last spans))))))
        (with-silent-modifications
          (dolist (span spans)
            (pcase-let ((`(,start ,end ,from ,to) span))
              (let ((at from))
                (while (< at to)
                  (let* ((next (with-current-buffer source (next-single-property-change at 'face nil to)))
                         (face (with-current-buffer source (get-text-property at 'face))))
                    (when face
                      (add-face-text-property (+ start (- at from)) (+ start (- next from)) face))
                    (setq at next))))
              (put-text-property start end 'pi-review-fontified t))))))))

(defvar pi-review-mode-map
  (let ((map (make-sparse-keymap)))
    (set-keymap-parent map special-mode-map)
    (define-key map (kbd "<escape>") #'pi-review-quit)
    map))
(define-derived-mode pi-review-mode special-mode "Pi review"
  "Read-only, syntax-coloured snapshot with synchronized peer scrolling."
  (setq-local truncate-lines t
              display-line-numbers nil
              word-wrap nil)
  (add-hook 'window-scroll-functions #'pi-review--sync-scroll nil t)
  (add-hook 'window-size-change-functions #'pi-review--fontify-visible nil t))
(declare-function evil-set-initial-state "evil-core")
(with-eval-after-load 'evil
  (evil-set-initial-state 'pi-review-mode 'emacs))

(defun pi-review--buffer (file text rows side &optional header)
  "Build a preview buffer for FILE and TEXT using ROWS and SIDE (0 or 1).
HEADER, a mode-line string, replaces the default header line."
  (let ((lines (vconcat (pi-review--lines text)))
        (source (pi-review--source-buffer file text))
        (buffer (generate-new-buffer (if (zerop side) "*pi current*" "*pi proposed*"))))
    (with-current-buffer buffer
      (pi-review-mode)
      (setq pi-review--source source
            pi-review--source-positions
            (with-current-buffer source
              (save-excursion
                (goto-char (point-min))
                (let ((positions (list (point))))
                  (while (< (point) (point-max)) (forward-line 1) (push (point) positions))
                  (vconcat (nreverse positions))))))
      (add-hook 'kill-buffer-hook #'pi-review--dispose-source nil t)
      (pi-review--theme-highlights)
      (let ((ending (if (or (string-empty-p text) (string-suffix-p "\n" text))
                        "" " (no final newline)")))
        (setq header-line-format
              (if header (concat header ending)
                (format "%s: %s — preview only%s; Esc closes"
                        (if (zerop side) "CURRENT" "PROPOSED") file ending))))
      (let ((inhibit-read-only t))
        (dolist (row rows)
          (let ((number (nth side row)) (start (point)))
            (insert (if number (aref lines (1- number)) "") "\n")
            (add-text-properties
             start (point)
             (list 'line-prefix
                   (propertize (if number (format "%5d │ " number) "      │ ")
                               'face 'line-number)
                   'pi-review-source-line number))
            (when (and number (nth 2 row))
              (add-face-text-property start (point)
                                      (if (zerop side) 'pi-review-removed 'pi-review-added) t)))))
      (goto-char (point-min)))
    buffer))

(defun pi-review--row-position (row)
  "Return the position at the start of ROW in the current buffer."
  (save-excursion
    (goto-char (point-min))
    (forward-line (1- row))
    (point)))

(defun pi-review--window-row (window position)
  "Return the row of POSITION in WINDOW's buffer."
  (with-current-buffer (window-buffer window) (line-number-at-pos position)))

(defun pi-review--align-peers (session window start)
  "Give every other pane of SESSION the start row of START and WINDOW's point row.
A peer whose start already matches is left alone, which is what stops the
panes' own scroll hooks from bouncing the alignment back and forth.  The start
is forced so redisplay honours it exactly; the point is moved to the same row
first so redisplay never has to scroll the peer to keep its point visible."
  (let ((start-row (pi-review--window-row window start))
        (point-row (pi-review--window-row window (window-point window))))
    (dolist (peer (pi-review--session-windows session))
      (when (and (window-live-p peer) (not (eq peer window))
                 (memq (window-buffer peer) (pi-review--session-buffers session)))
        (with-current-buffer (window-buffer peer)
          (let ((peer-start (pi-review--row-position start-row))
                (peer-point (pi-review--row-position point-row)))
            (unless (= (window-point peer) peer-point)
              (set-window-point peer peer-point))
            (unless (= (window-start peer) peer-start)
              (set-window-start peer peer-start))
            (pi-review--fontify-visible peer)))))))

(defun pi-review--settle (session window)
  "Re-align SESSION's panes to WINDOW and have them redrawn, after redisplay.
A scroll hook runs in the middle of redisplay, when a peer may already have
been drawn for this cycle.  Its start is then moved in the data but the glass
keeps the old rows, and redisplay forgets the pending request once the cycle
ends; that is why the left pane used to stand still while the right one
scrolled.  This pass, from a timer, aligns the data again and explicitly asks
for each peer to be redrawn.  Only `force-window-update' is safe here: an
unconditional `set-window-start' would re-run the peer's scroll hook and
loop forever."
  (setf (pi-review--session-settle-timer session) nil)
  (when (and (window-live-p window)
             (memq (window-buffer window) (pi-review--session-buffers session)))
    (let ((pi-review--scrolling t))
      (pi-review--align-peers session window (window-start window))
      (dolist (peer (pi-review--session-windows session))
        (when (and (window-live-p peer) (not (eq peer window)))
          (force-window-update peer))))))

(defun pi-review--sync-scroll (window start)
  "Keep the peers of WINDOW aligned with START, now and again after redisplay."
  (pi-review--fontify-visible window)
  (when (and pi-review--session (not pi-review--scrolling))
    (let ((pi-review--scrolling t)
          (session pi-review--session))
      (pi-review--align-peers session window start)
      (when (timerp (pi-review--session-settle-timer session))
        (cancel-timer (pi-review--session-settle-timer session)))
      (setf (pi-review--session-settle-timer session)
            (run-with-timer 0 nil #'pi-review--settle session window)))))

(defun pi-review--main-window ()
  "Return a source window, splitting beside a maximised chat when necessary.
Never reuse a chat, dialog, dedicated pane or side window."
  (or (get-window-with-predicate
       (lambda (window)
         (and (not (window-parameter window 'window-side))
              (not (with-current-buffer (window-buffer window)
                     (derived-mode-p 'ghostel-mode 'pi-review-mode)))
              (not (window-dedicated-p window))
              (not (window-minibuffer-p window)))))
      (split-window (window-main-window) nil 'left)))

(defun pi-review-close (session)
  "Release SESSION's owned preview views, leaving user replacement views alone."
  (when (timerp (pi-review--session-settle-timer session))
    (cancel-timer (pi-review--session-settle-timer session))
    (setf (pi-review--session-settle-timer session) nil))
  (pcase-dolist (`(,window ,buffer ,origin)
                (reverse (cl-mapcar #'list (pi-review--session-windows session)
                                    (pi-review--session-buffers session)
                                    (pi-review--session-origins session))))
    (when (and (window-live-p window) (eq (window-buffer window) buffer))
      (cond
       ((and origin (buffer-live-p (car origin)))
        (set-window-buffer window (car origin))
        (set-window-point window (nth 1 origin))
        (set-window-start window (nth 2 origin) t))
       ((eq (window-deletable-p window) t) (delete-window window))
       (t (set-window-buffer window (get-buffer-create "*scratch*")))))
    (dolist (marker (cdr origin)) (set-marker marker nil)))
  (dolist (buffer (pi-review--session-buffers session))
    (when (buffer-live-p buffer) (kill-buffer buffer)))
  (setf (pi-review--session-buffers session) nil
        (pi-review--session-windows session) nil
        (pi-review--session-origins session) nil))

(defun pi-review-quit ()
  "Close this preview without restoring an obsolete frame configuration."
  (interactive)
  (when pi-review--session (pi-review-close pi-review--session)))

;;;###autoload
(defun pi-review-show (file current proposed &optional headers previous)
  "Preview FILE's CURRENT and PROPOSED strings without changing FILE.
Both strings are full-file snapshots.  This function does not approve tools.
HEADERS, a list of two mode-line strings, replaces each side's header line,
for a caller showing something other than a proposal, such as recorded work.
PREVIOUS is replaced only after success, reusing its panes when still owned."
  (when (or (string-match-p "\0" current) (string-match-p "\0" proposed))
    (user-error "Binary files cannot be displayed in the text review"))
  (let* ((old (pi-review--lines current))
         (new (pi-review--lines proposed))
         (rows (pi-review--rows old new (pi-review--hunks current proposed)))
         (first-change (or (cl-position-if (lambda (row) (nth 2 row)) rows) 0))
         (configuration (current-window-configuration))
         (left (pi-review--buffer file current rows 0 (car headers)))
         (right (pi-review--buffer file proposed rows 1 (cadr headers)))
         (session (make-pi-review--session :buffers (list left right)))
         (existing (window-list))
         (reuse (and previous (= (length (pi-review--session-windows previous)) 2)
                     (cl-every (lambda (window) (and (window-live-p window)
                                 (memq (window-buffer window) (pi-review--session-buffers previous))))
                               (pi-review--session-windows previous)))))
    (condition-case err
        (with-selected-window (if reuse (car (pi-review--session-windows previous)) (pi-review--main-window))
          (let* ((a (selected-window))
                 (origin (if reuse (car (pi-review--session-origins previous)) (when (memq a existing)
                           (with-current-buffer (window-buffer a)
                             (list (current-buffer) (copy-marker (window-point a))
                                   (copy-marker (window-start a)))))))
                 (b (if reuse (cadr (pi-review--session-windows previous)) (split-window-right))))
            (setf (pi-review--session-windows session) (list a b)
                  (pi-review--session-origins session) (if reuse (pi-review--session-origins previous) (list origin nil)))
            (cl-mapc (lambda (window buffer)
                       (set-window-buffer window buffer)
                       (with-current-buffer buffer (setq pi-review--session session))
                       (with-selected-window window
                         (goto-char (point-min))
                         (forward-line first-change)
                         (recenter 2)
                         (pi-review--fontify-visible window)))
                     (list a b) (list left right))))
      (error
       (set-window-configuration configuration)
       (kill-buffer left)
       (kill-buffer right)
       (signal (car err) (cdr err))))
    (when previous
      (when reuse (setf (pi-review--session-windows previous) nil (pi-review--session-origins previous) nil))
      (pi-review-close previous))
    session))

;;;###autoload
(defun pi-review-file (file proposal)
  "Compare saved FILE with full-file PROPOSAL from another file.
Refuse unsaved source buffers rather than silently compare stale disk content."
  (interactive "fCurrent file: \nfProposed file: ")
  (let ((visiting (find-buffer-visiting file)))
    (when (and visiting (buffer-modified-p visiting))
      (user-error "Current file has unsaved edits; save or resolve them before review")))
  (pi-review-show
   file
   (with-temp-buffer (insert-file-contents file) (buffer-string))
   (with-temp-buffer (insert-file-contents proposal) (buffer-string))))

(provide 'pi-review)
;;; pi-review.el ends here
