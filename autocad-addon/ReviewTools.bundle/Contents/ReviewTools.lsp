;;; Review Tools for AutoCAD: drawing review marks in the style of Autodesk Design Review.
;;; Type RV for the tool window. MIT License.
;;; Every mark goes on the REVIEW layer and carries "RVIEW" extended data, so marks can be
;;; listed, given a status, hidden or erased without touching the drawing itself.
;;; Points are handled in the current UCS and converted when an object is made.

(vl-load-com)

(setq rv:layer "REVIEW"
      rv:app   "RVIEW"
      rv:statuses '(("Open" . 30) ("Accepted" . 94) ("Rejected" . 1) ("Completed" . 4))
      rv:stamps '(("APPROVED" . 94) ("APPROVED AS NOTED" . 74) ("REVIEWED" . 40) ("REVISE AND RESUBMIT" . 30)
                  ("NOT APPROVED" . 1) ("FOR INFORMATION" . 5) ("FOR CONSTRUCTION" . 5) ("PRELIMINARY" . 8) ("VOID" . 1)))

;; Tools shown on the toolbar and in the tool window: (command icon label help)
(setq rv:tools
  '(("RVBOX"   "box"     "Box callout"        "Box callout with an arrow")
    ("RVCIR"   "cir"     "Circle callout"     "Circle callout with an arrow")
    ("RVTRI"   "tri"     "Triangle callout"   "Triangle callout with an arrow")
    ("RVCBOX"  "cbox"    "Box + cloud"        "Box callout with a cloud box")
    ("RVCCIR"  "ccir"    "Circle + cloud"     "Circle callout with a cloud box")
    ("RVCTRI"  "ctri"    "Triangle + cloud"   "Triangle callout with a cloud box")
    ("RVPBOX"  "pbox"    "Box + outline"      "Box callout with a cloud around any outline")
    ("RVPCIR"  "pcir"    "Circle + outline"   "Circle callout with a cloud around any outline")
    ("RVPTRI"  "ptri"    "Triangle + outline" "Triangle callout with a cloud around any outline")
    ("RVISSUE" "issue"   "Review cloud"       "Cloud with an issue number and comment")
    ("RVPISSUE" "pissue" "Review outline"     "Issue number and comment, cloud around any outline")
    ("RVCLOUD" "cloud"   "Cloud only"         "Cloud with no comment")
    ("RVNOTE"  "note"    "Text note"          "Text in a box")
    ("RVHL"    "hl"      "Highlight box"      "See-through yellow box")
    ("RVHLP"   "hlp"     "Highlighter"        "See-through yellow line through the points you pick")
    ("RVLEN"   "len"     "Length"             "Measure a length and write it on the drawing")
    ("RVPER"   "per"     "Path length"        "Measure along a path")
    ("RVAREA"  "area"    "Area"               "Measure an area and its perimeter")
    ("RVANG"   "ang"     "Angle"              "Measure an angle")
    ("RVDIMQ"  "dimq"    "Missing dimension"  "Mark where a dimension is missing")
    ("RVTICK"  "tick"    "Checked"            "Mark items as checked")
    ("RVCROSS" "cross"   "Wrong"              "Mark items as wrong")
    ("RVREV"   "rev"     "Revision triangle"  "Numbered revision triangle")
    ("RVCOUNT" "count"   "Count"              "Number items as you click them")
    ("RVDEL"   "del"     "Delete mark"        "Mark what should be removed")
    ("RVMOVE"  "move"    "Move mark"          "Show where something should move to")
    ("RVSTAMP" "stamp"   "Stamp"              "Review stamp with your name and the date")
    ("RVLIST"  "list"    "Issue list"         "List issues, zoom to them, set their status, export")))

;;; ---------- general helpers ----------
(defun rv:error (msg)
  (if (not (wcmatch (strcase msg) "*CANCEL*,*QUIT*,*EXIT*")) (princ (strcat "\nReview Tools: " msg)))
  (redraw)
  (princ))

(defun rv:pt (x y) (list (float x) (float y) 0.0))
(defun rv:mid (a b) (rv:pt (/ (+ (car a) (car b)) 2.0) (/ (+ (cadr a) (cadr b)) 2.0)))
(defun rv:flat (p) (rv:pt (car p) (cadr p)))
(defun rv:wcs (p) (trans p 1 0))
(defun rv:ucsang () (angle '(0.0 0.0 0.0) (trans '(1.0 0.0 0.0) 1 0 T)))
(defun rv:rad (deg) (* pi (/ deg 180.0)))

(defun rv:date (/ s)
  (setq s (rtos (getvar "CDATE") 2 0))
  (strcat (substr s 1 4) "-" (substr s 5 2) "-" (substr s 7 2)))

(defun rv:rect (a b / x0 x1 y0 y1)
  (setq x0 (min (car a) (car b)) x1 (max (car a) (car b)) y0 (min (cadr a) (cadr b)) y1 (max (cadr a) (cadr b)))
  (list (rv:pt x0 y0) (rv:pt x1 y0) (rv:pt x1 y1) (rv:pt x0 y1)))

(defun rv:edges (pts) (mapcar 'list pts (append (cdr pts) (list (car pts)))))

;; Twice the signed area: positive when the outline runs anticlockwise
(defun rv:area2 (pts)
  (apply '+ (mapcar '(lambda (e) (- (* (caar e) (cadr (cadr e))) (* (car (cadr e)) (cadar e)))) (rv:edges pts))))

(defun rv:centre (pts / n)
  (setq n (float (length pts)))
  (rv:pt (/ (apply '+ (mapcar 'car pts)) n) (/ (apply '+ (mapcar 'cadr pts)) n)))

;; Where the line from a to b crosses the outline, nearest to b; b itself when it doesn't
(defun rv:hit (a b pts / best q)
  (foreach e (rv:edges pts)
    (if (and (setq q (inters a b (car e) (cadr e) T))
             (or (null best) (< (distance q b) (distance best b))))
      (setq best q)))
  (if best (rv:flat best) b))

;; Layer, data name and text size; run at the start of every tool
(defun rv:setup (/ d e v def)
  (regapp rv:app)
  (if (null (tblsearch "LAYER" rv:layer))
    (entmake (list '(0 . "LAYER") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLayerTableRecord")
                   (cons 2 rv:layer) '(70 . 0) '(62 . 1) '(6 . "Continuous")))
    (progn ; make sure new marks can be seen
      (setq e (tblobjname "LAYER" rv:layer) d (entget e))
      (setq d (subst (cons 62 (abs (cdr (assoc 62 d)))) (assoc 62 d) d))
      (setq d (subst (cons 70 (logand (cdr (assoc 70 d)) (~ 5))) (assoc 70 d) d))
      (entmod d)))
  (if (null rv:h)
    (progn
      (setq def (* (getvar "DIMTXT") (getvar "DIMSCALE")))
      (if (or (<= def 0.0) (< def (/ (getvar "VIEWSIZE") 400.0))) (setq def (/ (getvar "VIEWSIZE") 60.0)))
      (rv:asksize def)))
  (setq rv:ents nil rv:color nil
        rv:count (1+ (cond (rv:count) (0)))
        rv:id (strcat (rtos (* 1000000.0 (getvar "CDATE")) 2 0) "-" (itoa rv:count))))

(defun rv:asksize (def / v)
  (initget 6)
  (setq v (getdist (strcat "\nText height for review marks <" (rtos def) ">: ")))
  (setq rv:h (cond (v) (def))))

;;; ---------- making objects ----------
;; xd: extra data strings kept on the mark's main object
(defun rv:make (type sub data extra xd / e)
  (setq e (entmakex
    (append (list (cons 0 type) '(100 . "AcDbEntity") (cons 8 rv:layer))
            (if rv:color (list (cons 62 rv:color)))
            extra
            (list (cons 100 sub))
            data
            (list (list -3 (append (list rv:app (cons 1000 rv:id)) (mapcar '(lambda (s) (cons 1000 s)) xd)))))))
  (if e (setq rv:ents (cons e rv:ents)) (princ (strcat "\nReview Tools: AutoCAD did not accept a " type ".")))
  e)

(defun rv:vertex (p w1 w2 bulge)
  (setq p (rv:wcs p))
  (list (list 10 (car p) (cadr p)) (cons 40 w1) (cons 41 w2) (cons 42 bulge)))

(defun rv:pline (pts closed width bulge extra xd)
  (rv:make "LWPOLYLINE" "AcDbPolyline"
    (append (list (cons 90 (length pts)) (cons 70 (if closed 1 0)))
            (apply 'append (mapcar '(lambda (p) (rv:vertex p width width bulge)) pts)))
    extra xd))

(defun rv:line (a b) (rv:pline (list a b) nil 0.0 0.0 nil nil))

(defun rv:circle (c r)
  (rv:make "CIRCLE" "AcDbCircle" (list (cons 10 (rv:wcs c)) (cons 40 r)) nil nil))

;; Line with a filled arrowhead at b
(defun rv:arrow (a b / s ang base l r)
  (setq s (min (* 1.2 rv:h) (* 0.6 (distance a b))) ang (angle b a) base (polar b ang s)
        l (rv:wcs (polar base (+ ang (/ pi 2)) (* 0.2 s))) r (rv:wcs (polar base (- ang (/ pi 2)) (* 0.2 s))) b (rv:wcs b))
  (rv:line a base)
  (rv:make "SOLID" "AcDbTrace" (list (cons 10 b) (cons 11 l) (cons 12 r) (cons 13 r)) nil nil))

;; Revision cloud along an outline, arcs curving outward
(defun rv:cloud (pts xd / out n len ang i)
  (foreach e (rv:edges pts)
    (setq len (distance (car e) (cadr e)) ang (angle (car e) (cadr e))
          n (max 1 (fix (+ 0.5 (/ len (* 2.0 rv:h))))) i 0)
    (if (> len 1e-8)
      (repeat n (setq out (cons (polar (car e) ang (/ (* len i) n)) out) i (1+ i)))))
  (rv:pline (reverse out) T 0.0 (if (> (rv:area2 pts) 0.0) 0.5 -0.5) nil xd))

;;; ---------- text ----------
(defun rv:textwidth (s h / b st wf)
  (setq st (getvar "TEXTSTYLE") wf (cdr (assoc 41 (tblsearch "STYLE" st)))
        b (textbox (list (cons 1 s) (cons 40 h) (cons 7 st) (cons 41 (cond (wf) (1.0))))))
  (if b (- (caadr b) (caar b)) 0.0))

(defun rv:split (s ch / i out)
  (while (setq i (vl-string-search ch s))
    (setq out (cons (substr s 1 i) out) s (substr s (+ i 1 (strlen ch)))))
  (reverse (cons s out)))

(defun rv:join (lst sep / s)
  (setq s (car lst))
  (foreach x (cdr lst) (setq s (strcat s sep x)))
  s)

(defun rv:replace (s a b) (rv:join (rv:split s a) b))

;; Break text into lines no wider than w
(defun rv:wrap (s w h / out ln try)
  (setq ln "")
  (foreach word (rv:split s " ")
    (setq try (if (= ln "") word (strcat ln " " word)))
    (if (or (= ln "") (<= (rv:textwidth try h) w)) (setq ln try) (setq out (cons ln out) ln word)))
  (reverse (cons ln out)))

;; Multiline text. att: 1 top left, 5 middle. Lines are already wrapped.
(defun rv:mtext (p lines h att rot / s chunks)
  (setq s (rv:join (mapcar '(lambda (x) (rv:replace (rv:replace (rv:replace x "\\" "\\\\") "{" "\\{") "}" "\\}")) lines) "\\P"))
  (while (> (strlen s) 240) (setq chunks (cons (cons 3 (substr s 1 240)) chunks) s (substr s 241)))
  (rv:make "MTEXT" "AcDbMText"
    (append (list (cons 10 (rv:wcs p)) (cons 40 h) '(41 . 0.0) (cons 71 att) '(72 . 5))
            (reverse chunks)
            (list (cons 1 s) (cons 7 (getvar "TEXTSTYLE")) (cons 50 (+ rot (rv:ucsang)))))
    nil nil))

;; Size of wrapped lines: (width height)
(defun rv:textsize (lines h)
  (list (apply 'max (mapcar '(lambda (l) (rv:textwidth l h)) lines)) (* h (+ 1.0 (* 1.667 (1- (length lines)))))))

(defun rv:asktext (msg / s)
  (setq s (getstring T msg))
  (if (= s "") "-" s))

;; Label for a line from a to b, on its upper side and never upside down
(defun rv:along (a b s / r)
  (setq r (angle a b))
  (if (and (> r (+ (/ pi 2) 1e-6)) (<= r (+ (* 1.5 pi) 1e-6))) (setq r (- r pi)))
  (rv:mtext (polar (rv:mid a b) (+ r (/ pi 2)) rv:h) (list s) rv:h 5 r))

;;; ---------- picking ----------
;; Click points until Enter. U takes back the last one.
(defun rv:getpts (msg minimum closed / p pts go)
  (setq p (getpoint (strcat "\n" msg ", first point: ")))
  (if p
    (progn
      (setq pts (list (rv:flat p)) go T)
      (while go
        (initget "Undo")
        (setq p (getpoint (car pts) "\nNext point [Undo] <finish>: "))
        (cond
          ((= p "Undo") (if (cdr pts) (setq pts (cdr pts))) (redraw))
          (p (setq pts (cons (rv:flat p) pts)))
          ((< (length pts) minimum) (princ (strcat "\nPick at least " (itoa minimum) " points.")))
          (T (setq go nil)))
        (if go (mapcar '(lambda (a b) (grdraw a b 1)) pts (cdr pts))))
      (redraw)
      (reverse pts))))

(defun rv:getbox (msg / a b)
  (if (and (setq a (getpoint (strcat "\n" msg ", first corner: "))) (setq b (getcorner a "\nOther corner: ")))
    (if (or (equal (car a) (car b) 1e-8) (equal (cadr a) (cadr b) 1e-8))
      (progn (princ "\nThat box has no size.") nil)
      (rv:rect a b))))

;; Keep the objects of one mark together, so they select and move as one
(defun rv:group (/ dict g)
  (if (cdr rv:ents)
    (if (and (setq dict (dictsearch (namedobjdict) "ACAD_GROUP"))
             (setq g (entmakex (append '((0 . "GROUP") (100 . "AcDbGroup") (300 . "Review mark") (70 . 0) (71 . 1))
                                       (mapcar '(lambda (e) (cons 340 e)) (reverse rv:ents))))))
      (dictadd (cdr (assoc -1 dict)) (strcat "RV_" (vl-string-translate "-" "_" rv:id)) g)))
  (setq rv:ents nil)
  (princ))

;;; ---------- callouts ----------
;; Balloon centred on c. Returns its outline as points, for the leader.
(defun rv:balloon (shape c lines / sz w h k pts i)
  (setq sz (rv:textsize lines rv:h) w (+ (car sz) (* 1.2 rv:h)) h (+ (cadr sz) (* 1.2 rv:h)))
  (cond
    ((= shape "box")
      (setq pts (rv:rect (rv:pt (- (car c) (/ w 2)) (- (cadr c) (/ h 2))) (rv:pt (+ (car c) (/ w 2)) (+ (cadr c) (/ h 2)))))
      (rv:pline pts T 0.0 0.0 nil nil)
      (rv:mtext c lines rv:h 5 0.0))
    ((= shape "circle")
      (setq h (* h (sqrt 2.0)) w (max (* w (sqrt 2.0)) h) i 0)
      (rv:make "ELLIPSE" "AcDbEllipse"
        (list (cons 10 (rv:wcs c)) (cons 11 (trans (rv:pt (/ w 2) 0) 1 0 T)) (cons 40 (/ h w)) '(41 . 0.0) (cons 42 (* 2 pi))) nil nil)
      (repeat 48
        (setq k (/ (* 2 pi i) 48) i (1+ i)
              pts (cons (rv:pt (+ (car c) (* (/ w 2) (cos k))) (+ (cadr c) (* (/ h 2) (sin k)))) pts)))
      (rv:mtext c lines rv:h 5 0.0))
    (T ; triangle: the text sits in its lower half
      (setq pts (list (rv:pt (- (car c) w) (- (cadr c) h)) (rv:pt (+ (car c) w) (- (cadr c) h)) (rv:pt (car c) (+ (cadr c) h))))
      (rv:pline pts T 0.0 0.0 nil nil)
      (rv:mtext (rv:pt (car c) (- (cadr c) (/ h 2))) lines rv:h 5 0.0)))
  pts)

;; mark: "arrow", "box" (cloud box) or "poly" (cloud around any outline)
(defun rv:callout (shape mark / *error* tip spot c s from out)
  (setq *error* rv:error)
  (rv:setup)
  (cond
    ((= mark "arrow") (if (setq tip (getpoint "\nPoint to mark: ")) (setq tip (rv:flat tip))))
    ((setq spot (if (= mark "box") (rv:getbox "Cloud") (rv:getpts "Cloud outline" 3 T))) (setq tip (rv:centre spot))))
  (if (and tip (setq c (getpoint tip "\nWhere the text goes: ")))
    (progn
      (setq c (rv:flat c) s (rv:asktext "\nText: "))
      (if spot (rv:cloud spot nil))
      (setq out (rv:balloon shape c (rv:wrap s (* 25 rv:h) rv:h)) from (rv:hit c tip out))
      (if spot
        (progn (setq tip (rv:hit tip from spot)) (if (> (distance from tip) (* 0.1 rv:h)) (rv:line from tip)))
        (if (> (distance from tip) (* 0.1 rv:h)) (rv:arrow from tip)))
      (rv:group)))
  (princ))

(defun c:RVBOX  () (rv:callout "box" "arrow"))
(defun c:RVCIR  () (rv:callout "circle" "arrow"))
(defun c:RVTRI  () (rv:callout "triangle" "arrow"))
(defun c:RVCBOX () (rv:callout "box" "box"))
(defun c:RVCCIR () (rv:callout "circle" "box"))
(defun c:RVCTRI () (rv:callout "triangle" "box"))
(defun c:RVPBOX () (rv:callout "box" "poly"))
(defun c:RVPCIR () (rv:callout "circle" "poly"))
(defun c:RVPTRI () (rv:callout "triangle" "poly"))

(defun c:RVNOTE (/ *error* c)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq c (getpoint "\nCentre of the note: "))
    (progn (rv:balloon "box" (rv:flat c) (rv:wrap (rv:asktext "\nNote: ") (* 40 rv:h) rv:h)) (rv:group)))
  (princ))

;;; ---------- numbered issues ----------
;; Issue data on the cloud or triangle: id, "ISSUE" or "REV", number, status, comment, author, date
(defun rv:xdata (e) (mapcar 'cdr (cdr (cadr (assoc -3 (entget e (list rv:app)))))))

(defun rv:marks (/ ss i out)
  (if (setq ss (ssget "_X" (list (list -3 (list rv:app)))))
    (progn (setq i 0) (repeat (sslength ss) (setq out (cons (ssname ss i) out) i (1+ i)))))
  out)

;; ((ename id kind number status comment author date) ...) in number order
(defun rv:issues (/ x out)
  (foreach e (rv:marks)
    (setq x (rv:xdata e))
    (if (member (cadr x) '("ISSUE" "REV")) (setq out (cons (cons e x) out))))
  (vl-sort out '(lambda (a b)
    (if (= (nth 2 a) (nth 2 b)) (< (atoi (nth 3 a)) (atoi (nth 3 b))) (< (nth 2 a) (nth 2 b))))))

(defun rv:nextnum (kind / n)
  (setq n 0)
  (foreach i (rv:issues) (if (= (nth 2 i) kind) (setq n (max n (atoi (nth 3 i))))))
  (1+ n))

;; Extended data strings hold up to 255 characters
(defun rv:issuedata (kind n s) (list kind (itoa n) "Open" (substr s 1 240) (getvar "LOGINNAME") (rv:date)))

(defun rv:issue (pts / n s r c)
  (if pts
    (progn
      (setq n (rv:nextnum "ISSUE") s (rv:asktext (strcat "\nIssue #" (itoa n) ", comment: "))
            rv:color (cdr (assoc "Open" rv:statuses))
            c (rv:pt (apply 'max (mapcar 'car pts)) (apply 'max (mapcar 'cadr pts))) r (* 1.1 rv:h))
      (rv:cloud pts (rv:issuedata "ISSUE" n s))
      (setq c (rv:pt (+ (car c) (* 1.3 r)) (+ (cadr c) (* 1.3 r))))
      (rv:circle c r)
      (rv:mtext c (list (itoa n)) rv:h 5 0.0)
      (rv:mtext (rv:pt (apply 'min (mapcar 'car pts)) (- (apply 'min (mapcar 'cadr pts)) rv:h))
        (rv:wrap (strcat "#" (itoa n) ": " s) (* 30 rv:h) rv:h) rv:h 1 0.0)
      (rv:group)
      (princ (strcat "\nIssue #" (itoa n) " added. RVLIST shows them all."))))
  (princ))

(defun c:RVISSUE (/ *error*) (setq *error* rv:error) (rv:setup) (rv:issue (rv:getbox "Review cloud")))
(defun c:RVPISSUE (/ *error*) (setq *error* rv:error) (rv:setup) (rv:issue (rv:getpts "Review cloud" 3 T)))

(defun c:RVREV (/ *error* p n s r pts)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq p (getpoint "\nWhere the revision triangle goes: "))
    (progn
      (setq p (rv:flat p) n (rv:nextnum "REV") s (rv:asktext (strcat "\nRevision " (itoa n) ", what changed: ")) r (* 1.8 rv:h)
            pts (mapcar '(lambda (d) (polar p (rv:rad d) r)) '(90 210 330)))
      (rv:pline pts T 0.0 0.0 nil (rv:issuedata "REV" n s))
      (rv:mtext p (list (itoa n)) rv:h 5 0.0)
      (rv:group)))
  (princ))

(defun c:RVCLOUD (/ *error* pts)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq pts (rv:getbox "Cloud")) (progn (rv:cloud pts nil) (rv:group)))
  (princ))

;;; ---------- highlighters ----------
(setq rv:clear '((440 . 33554534))) ; 60% see-through

(defun c:RVHL (/ *error* q)
  (setq *error* rv:error)
  (rv:setup)
  (setq rv:color 2)
  (if (setq q (rv:getbox "Highlight"))
    (progn
      (setq q (mapcar 'rv:wcs q))
      (rv:make "SOLID" "AcDbTrace" (list (cons 10 (nth 0 q)) (cons 11 (nth 1 q)) (cons 12 (nth 3 q)) (cons 13 (nth 2 q))) rv:clear nil)))
  (princ))

(defun c:RVHLP (/ *error* pts)
  (setq *error* rv:error)
  (rv:setup)
  (setq rv:color 2)
  (if (setq pts (rv:getpts "Highlighter" 2 nil)) (rv:pline pts nil (* 1.6 rv:h) 0.0 rv:clear nil))
  (princ))

;;; ---------- measuring ----------
(defun rv:tick (p ang / d)
  (setq d (* 0.5 rv:h))
  (rv:line (polar p (+ ang (rv:rad 45)) d) (polar p (+ ang (rv:rad 225)) d)))

(defun rv:span (lab / a b)
  (if (and (setq a (getpoint "\nFirst point: ")) (setq b (getpoint a "\nSecond point: ")))
    (progn
      (setq a (rv:flat a) b (rv:flat b))
      (if (> (distance a b) 1e-8)
        (progn
          (if (null lab)
            (progn (setq lab (rtos (distance a b)))
              (princ (strcat "\nLength " lab ", dX " (rtos (abs (- (car b) (car a)))) ", dY " (rtos (abs (- (cadr b) (cadr a))))))))
          (rv:line a b) (rv:tick a (angle a b)) (rv:tick b (angle a b))
          (rv:along a b lab)
          (rv:group)))))
  (princ))

(defun c:RVLEN (/ *error*) (setq *error* rv:error) (rv:setup) (rv:span nil))
(defun c:RVDIMQ (/ *error*) (setq *error* rv:error) (rv:setup) (rv:span "Dimension missing"))

(defun rv:pathlen (pts) (apply '+ (mapcar 'distance pts (cdr pts))))

(defun c:RVPER (/ *error* pts a b s)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq pts (rv:getpts "Path" 2 nil))
    (progn
      (setq s (rtos (rv:pathlen pts)))
      (mapcar '(lambda (p q) (if (or (null a) (> (distance p q) (distance a b))) (setq a p b q))) pts (cdr pts))
      (rv:pline pts nil 0.0 0.0 nil nil)
      (rv:along a b s)
      (rv:group)
      (princ (strcat "\nPath length " s))))
  (princ))

(defun c:RVAREA (/ *error* pts s p)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq pts (rv:getpts "Area" 3 T))
    (progn
      ;; metres when the drawing says it is in millimetres
      (setq s (abs (/ (rv:area2 pts) 2.0)) p (rtos (rv:pathlen (append pts (list (car pts))))))
      (setq s (if (= (getvar "INSUNITS") 4) (strcat (rtos (/ s 1e6) 2 3) " m2") (rtos s 2 (getvar "LUPREC"))))
      (rv:pline pts T 0.0 0.0 nil nil)
      (rv:mtext (rv:centre pts) (list (strcat "Area " s) (strcat "Perimeter " p)) rv:h 5 0.0)
      (rv:group)
      (princ (strcat "\nArea " s ", perimeter " p))))
  (princ))

(defun c:RVANG (/ *error* v a b d a1 r s)
  (setq *error* rv:error)
  (rv:setup)
  (if (and (setq v (getpoint "\nCorner of the angle: ")) (setq a (getpoint v "\nPoint on the first line: ")) (setq b (getpoint v "\nPoint on the second line: ")))
    (progn
      (setq v (rv:flat v) a (rv:flat a) b (rv:flat b) a1 (angle v a) d (- (angle v b) a1))
      (if (< d 0) (setq d (+ d (* 2 pi))))
      (if (> d pi) (setq a1 (angle v b) d (- (* 2 pi) d))) ; the smaller angle, anticlockwise from a1
      (setq r (min (* 4 rv:h) (* 0.5 (min (distance v a) (distance v b)))) s (strcat (rtos (/ (* 180.0 d) pi) 2 1) "%%d"))
      (rv:pline (list a v b) nil 0.0 0.0 nil nil)
      (rv:make "LWPOLYLINE" "AcDbPolyline"
        (append (list '(90 . 2) '(70 . 0)) (rv:vertex (polar v a1 r) 0.0 0.0 (/ (sin (/ d 4)) (cos (/ d 4)))) (rv:vertex (polar v (+ a1 d) r) 0.0 0.0 0.0)) nil nil)
      (rv:mtext (polar v (+ a1 (/ d 2)) (+ r (* 2.5 rv:h))) (list s) rv:h 5 0.0)
      (rv:group)))
  (princ))

;;; ---------- check marks ----------
;; Place marks until Enter; each is an undoable part of the same command
(defun rv:each (msg color fn / p)
  (rv:setup)
  (setq rv:color color)
  (while (setq p (getpoint msg)) (apply fn (list (rv:flat p))) (rv:setup) (setq rv:color color))
  (princ))

(defun c:RVTICK (/ *error*)
  (setq *error* rv:error)
  (rv:each "\nItem that is right <finish>: " 94
    '(lambda (p) (rv:pline (list (rv:pt (- (car p) rv:h) (cadr p)) (rv:pt (- (car p) (* 0.3 rv:h)) (- (cadr p) (* 0.8 rv:h))) (rv:pt (+ (car p) (* 1.1 rv:h)) (+ (cadr p) rv:h))) nil (* 0.2 rv:h) 0.0 nil nil))))

(defun c:RVCROSS (/ *error*)
  (setq *error* rv:error)
  (rv:each "\nItem that is wrong <finish>: " 1
    '(lambda (p)
       (foreach d '(45 135) (rv:pline (list (polar p (rv:rad d) rv:h) (polar p (rv:rad (+ d 180)) rv:h)) nil (* 0.2 rv:h) 0.0 nil nil))
       (rv:group))))

(defun c:RVCOUNT (/ *error* n)
  (setq *error* rv:error n 0)
  (rv:each "\nItem to count <finish>: " nil
    '(lambda (p)
       (setq n (1+ n))
       (rv:circle p (* 1.1 rv:h)) (rv:mtext p (list (itoa n)) rv:h 5 0.0) (rv:group)))
  (princ (strcat "\nCounted " (itoa n) "."))
  (princ))

(defun c:RVDEL (/ *error* q)
  (setq *error* rv:error)
  (rv:setup)
  (if (setq q (rv:getbox "What to remove"))
    (progn
      (rv:pline q T 0.0 0.0 nil nil) (rv:line (nth 0 q) (nth 2 q)) (rv:line (nth 1 q) (nth 3 q))
      (rv:mtext (rv:pt (car (rv:mid (nth 2 q) (nth 3 q))) (+ (cadr (nth 2 q)) rv:h)) '("DELETE") rv:h 5 0.0)
      (rv:group)))
  (princ))

(defun c:RVMOVE (/ *error* q p c dx dy r)
  (setq *error* rv:error)
  (rv:setup)
  (if (and (setq q (rv:getbox "What to move")) (setq c (rv:centre q)) (setq p (getpoint c "\nWhere it should go: ")))
    (progn
      (setq p (rv:flat p) dx (- (car p) (car c)) dy (- (cadr p) (cadr c))
            r (mapcar '(lambda (v) (rv:pt (+ (car v) dx) (+ (cadr v) dy))) q))
      (rv:pline q T 0.0 0.0 nil nil) (rv:pline r T 0.0 0.0 nil nil)
      (rv:arrow (rv:hit c p q) (rv:hit p c r))
      (rv:along c p "MOVE")
      (rv:group)))
  (princ))

;;; ---------- stamps ----------
(defun c:RVSTAMP (/ *error* i n p st sub h w ht)
  (setq *error* rv:error)
  (rv:setup)
  (setq i 0)
  (foreach s rv:stamps (setq i (1+ i)) (princ (strcat "\n  " (itoa i) "  " (car s))))
  (initget 6)
  (setq n (cond ((getint "\nStamp number <1>: ")) (1)))
  (if (and (setq st (nth (1- n) rv:stamps)) (setq p (getpoint (strcat "\nWhere " (car st) " goes: "))))
    (progn
      (setq p (rv:flat p) rv:color (cdr st) h (* 2 rv:h) sub (strcat (getvar "LOGINNAME") "  " (rv:date))
            w (+ (max (rv:textwidth (car st) h) (rv:textwidth sub rv:h)) (* 3 rv:h)) ht (* 5.5 rv:h))
      (rv:pline (rv:rect (rv:pt (- (car p) (/ w 2)) (- (cadr p) (/ ht 2))) (rv:pt (+ (car p) (/ w 2)) (+ (cadr p) (/ ht 2)))) T (* 0.25 rv:h) 0.0 nil nil)
      (rv:mtext (rv:pt (car p) (+ (cadr p) (* 0.8 rv:h))) (list (car st)) h 5 0.0)
      (rv:mtext (rv:pt (car p) (- (cadr p) (* 1.5 rv:h))) (list sub) rv:h 5 0.0)
      (rv:group)))
  (princ))

;;; ---------- issue list ----------
(defun rv:setstatus (issue status / d col)
  (setq col (cdr (assoc status rv:statuses)))
  (foreach e (rv:marks)
    (if (= (car (rv:xdata e)) (nth 1 issue))
      (progn
        (setq d (entget e))
        (entmod (if (assoc 62 d) (subst (cons 62 col) (assoc 62 d) d) (append d (list (cons 62 col))))))))
  (setq d (list (nth 1 issue) (nth 2 issue) (nth 3 issue) status (nth 5 issue) (nth 6 issue) (nth 7 issue)))
  (entmod (append (entget (car issue)) (list (list -3 (cons rv:app (mapcar '(lambda (s) (cons 1000 s)) d)))))))

(defun rv:label (i)
  (strcat (if (= (nth 2 i) "REV") "Rev " "#") (nth 3 i) "\t" (nth 4 i) "\t" (nth 5 i)))

(defun rv:zoomto (i / d xs ys pad p)
  (setq d (entget (car i)))
  (foreach g d (if (= (car g) 10) (setq p (trans (list (cadr g) (caddr g) 0.0) 0 1) xs (cons (car p) xs) ys (cons (cadr p) ys))))
  (setq pad (max (* 12 (cond (rv:h) (1.0))) (- (apply 'max xs) (apply 'min xs)) (- (apply 'max ys) (apply 'min ys))))
  ;; an issue on another tab: go there first
  (if (/= (cdr (assoc 410 d)) (getvar "CTAB")) (setvar "CTAB" (cdr (assoc 410 d))))
  (command "_.ZOOM" "_W" "_NON" (list (- (apply 'min xs) pad) (- (apply 'min ys) pad)) "_NON" (list (+ (apply 'max xs) pad) (+ (apply 'max ys) pad))))

(defun rv:csv (/ f fn q)
  (setq q '(lambda (s) (strcat "\"" (rv:replace s "\"" "\"\"") "\"")))
  (if (setq fn (getfiled "Save the issue list" (strcat (getvar "DWGPREFIX") (vl-filename-base (getvar "DWGNAME")) "-review") "csv" 1))
    (if (setq f (open fn "w"))
      (progn
        (write-line "Type,Number,Status,Comment,Author,Date" f)
        (foreach i (rv:issues)
          (write-line (rv:join (mapcar q (cons (if (= (nth 2 i) "REV") "Revision" "Issue") (cdddr i))) ",") f))
        (close f)
        (princ (strcat "\nSaved " fn)))
      (princ "\nThat file could not be written. Is it open in Excel?")))
  (princ))

(defun c:RVCSV (/ *error*) (setq *error* rv:error) (if (rv:issues) (rv:csv) (princ "\nNo issues yet.")) (princ))

;; Write the dialog text to a temporary file and load it. Returns the dialog id.
(defun rv:dialog (lines / f fn id)
  (setq fn (vl-filename-mktemp "rv" nil ".dcl") f (open fn "w"))
  (foreach l lines (write-line l f))
  (close f)
  (setq id (load_dialog fn))
  (vl-file-delete fn)
  id)

(defun c:RVLIST (/ *error* id r all sel)
  (setq *error* rv:error r 9 sel "0")
  (while (and (>= r 2) (/= r 3))
    (if (null (setq all (rv:issues)))
      (progn (princ "\nNo issues yet. RVISSUE adds one.") (setq r 0))
      (progn
        (setq id (rv:dialog '("rvlist : dialog { label = \"Review issues\";"
          "  : list_box { key = \"list\"; width = 80; height = 18; tabs = \"8 20\"; }"
          "  : row { : button { key = \"go\"; label = \"&Zoom to\"; is_default = true; }"
          "    : button { key = \"Open\"; label = \"&Open\"; } : button { key = \"Accepted\"; label = \"&Accepted\"; }"
          "    : button { key = \"Rejected\"; label = \"&Rejected\"; } : button { key = \"Completed\"; label = \"&Completed\"; } }"
          "  : row { : button { key = \"csv\"; label = \"&Export CSV\"; } : button { key = \"cancel\"; label = \"Close\"; is_cancel = true; } } }")))
        (if (>= (atoi sel) (length all)) (setq sel "0"))
        (if (new_dialog "rvlist" id)
          (progn
            (start_list "list") (mapcar 'add_list (mapcar 'rv:label all)) (end_list)
            (set_tile "list" sel)
            (action_tile "list" "(setq sel $value)")
            (action_tile "go" "(setq sel (get_tile \"list\")) (done_dialog 3)")
            (action_tile "csv" "(done_dialog 4)")
            (foreach s rv:statuses
              (action_tile (car s) (strcat "(setq sel (get_tile \"list\")) (rv:setstatus (nth (atoi sel) all) \"" (car s) "\") (done_dialog 2)")))
            (setq r (start_dialog)))
          (setq r 0))
        (unload_dialog id)
        (cond ((= r 3) (rv:zoomto (nth (atoi sel) all))) ((= r 4) (rv:csv))))))
  (princ))

;;; ---------- showing, hiding and erasing ----------
(defun c:RVSHOW (/ d)
  (if (tblsearch "LAYER" rv:layer)
    (progn
      (setq d (entget (tblobjname "LAYER" rv:layer)))
      (entmod (subst (cons 62 (- (cdr (assoc 62 d)))) (assoc 62 d) d))
      (command "_.REGEN")
      (princ (if (> (cdr (assoc 62 d)) 0) "\nReview marks hidden. RVSHOW brings them back." "\nReview marks shown.")))
    (princ "\nNo review marks yet."))
  (princ))

(defun c:RVCLEAR (/ all)
  (if (setq all (rv:marks))
    (progn
      (initget "Yes No")
      (if (= (getkword (strcat "\nErase all review marks (" (itoa (length all)) " objects) from this drawing? [Yes/No] <No>: ")) "Yes")
        (progn (mapcar 'entdel all) (princ "\nReview marks erased. U brings them back."))))
    (princ "\nNo review marks in this drawing."))
  (princ))

(defun c:RVSIZE (/ *error*)
  (setq *error* rv:error)
  (rv:asksize (cond (rv:h) ((/ (getvar "VIEWSIZE") 60.0))))
  (princ))

;;; ---------- tool window and toolbar ----------
(defun c:RV (/ *error* id r i cmd lines)
  (setq *error* rv:error i 0
        lines '("rvtools : dialog { label = \"Review Tools\"; : row { : column {"))
  (foreach tl rv:tools
    (if (and (> i 0) (= 0 (rem i 9))) (setq lines (cons "} : column {" lines)))
    (setq i (1+ i)
          lines (cons (strcat ": button { key = \"" (car tl) "\"; label = \"" (caddr tl) "\"; width = 22; }") lines)))
  (setq lines (append '("} } : row { : button { key = \"RVSIZE\"; label = \"Text height\"; } : button { key = \"RVSHOW\"; label = \"Show or hide marks\"; } : button { key = \"RVCLEAR\"; label = \"Erase all marks\"; } : button { key = \"cancel\"; label = \"Close\"; is_cancel = true; } } }") lines))
  (setq id (rv:dialog (reverse lines)))
  (if (new_dialog "rvtools" id)
    (progn
      (foreach k (append (mapcar 'car rv:tools) '("RVSIZE" "RVSHOW" "RVCLEAR"))
        (action_tile k "(setq cmd $key) (done_dialog 1)"))
      (setq r (start_dialog))))
  (unload_dialog id)
  (if (and cmd (= r 1)) (eval (list (read (strcat "c:" cmd)))))
  (princ))

(defun rv:icon (name size / f)
  (setq f (strcat "rv_" name "_" size ".bmp"))
  (cond ((findfile f))
        ((findfile (strcat (cond ((getenv "APPDATA")) ("")) "\\Autodesk\\ApplicationPlugins\\ReviewTools.bundle\\Contents\\Icons\\" f)))))

(defun rv:toolbar (/ bars tb btn i a b)
  (setq bars (vla-get-toolbars (vla-item (vla-get-menugroups (vlax-get-acad-object)) "ACAD"))
        tb (vl-catch-all-apply 'vla-item (list bars "Review Tools")))
  (if (vl-catch-all-error-p tb)
    (progn
      (setq tb (vla-add bars "Review Tools") i 0)
      (foreach tl rv:tools
        (setq btn (vla-addtoolbarbutton tb i (caddr tl) (cadddr tl) (strcat (chr 3) (chr 3) "_" (car tl) " ")) i (1+ i)
              a (rv:icon (cadr tl) "16") b (rv:icon (cadr tl) "32"))
        (if (and a b) (vla-setbitmaps btn a b)))))
  (vla-put-visible tb :vlax-true)
  tb)

(defun c:RVBAR (/ r)
  (setq r (vl-catch-all-apply 'rv:toolbar nil))
  (if (not (vl-catch-all-error-p r)) (setenv "ReviewToolsBar" "1"))
  (princ (if (vl-catch-all-error-p r)
    (strcat "\nThe toolbar could not be made here (" (vl-catch-all-error-message r) "). Type RV for the tool window.")
    "\nReview Tools toolbar is on. Drag it where you like."))
  (princ))

;; First start after installing: put the toolbar up once. After that AutoCAD remembers it, and RVBAR brings it back.
(if (null (getenv "ReviewToolsBar")) (c:RVBAR))
(princ "\nReview Tools loaded. Type RV for the tool window, or RVBAR for the toolbar.")
(princ)
