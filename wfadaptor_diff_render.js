/*
  This file is part of cpee-layout.

  cpee-layout is free software: you can redistribute it and/or modify it under
  the terms of the GNU Lesser General Public License as published by the Free
  Software Foundation, either version 3 of the License, or (at your option) any
  later version.

  cpee-layout is distributed in the hope that it will be useful, but WITHOUT
  ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
  FOR A PARTICULAR PURPOSE.  See the GNU Lesser General Public License for more
  details.

  You should have received a copy of the GNU Lesser General Public License
  along with cpee-layout (file LICENSE in the main directory). If not, see
  <http://www.gnu.org/licenses/>.
*/

//
// wfadaptor_diff_render.js
//
// Two models side by side, aligned row by row: wherever one side has
// something the other lacks, the other side gets <empty/> elements, as many
// as that something has rows. Needs wfadaptor_diff_xy.js, and for diff_draw
// wfadaptor_extended_columns.js.
//
//   diff_draw(gold, gnew, old_doc, new_doc)  draws both models, the label columns and the colours
//   diff_keep_labels(graphrealization)       draw_labels only keeps the labels, for diff_draw
//   diff_description(doc)                    the <description> of a model or testset, as a document
//
//   diff_name(doc)                    core elements without id/eid get their xydiff key as eid
//   diff_heights(metrics, doc)        key → rows, from get_svg_metrics() of the drawn doc
//   diff_pad(old, new, hold, hnew)    → [old', new', marks, moved, changes], padded copies, eid → kind of change, moved keys, xydiff_compare
//   diff_labels(lold, lnew)           the label rows for both padded drawings
//   diff_rows(mold, mnew, marks)      the kind of change of every row, for the stripes
//   diff_move_labels(...)             the 'Diff' column (type move): an arrow per move
//   diff_detail_labels(...)           the columns Annotations, Documentation, Code, Parameters, Arguments:
//                                     P, A, C, An, Do where it changed, the changes in a dialog on mouse over
//
// As both padded drawings have the same rows, they share one set of label
// rows: model 1, model 2, then the label columns.
//
// The old side gets placeholders for inserts and move destinations, the new
// side for deletes and move origins. Only the top of a changed subtree gets
// one: below an inserted, moved or deleted element nothing is padded, so its
// height is the one of the original drawing. In every gap the things only the
// old model has come first, then the things only the new model has.
// Branches (parallel_branch, alternative, otherwise) cannot be replaced by
// empties (a parallel or choose takes only branches), so their placeholder is
// a branch of the same type, with empties for the rows of its content.
//

'use strict';

const DIFF_X = (typeof xydiff_compare == 'undefined') ? require('./wfadaptor_diff_xy.js') : { xydiff_compare, xydiff_collect };
const DIFF_NS = 'http://cpee.org/ns/description/1.0';
const DIFF_BRANCH = new Set(['parallel_branch', 'alternative', 'otherwise']);

const diff_key_of = (node) => node.nodeType == 1 ? (node.getAttribute('id') || node.getAttribute('eid')) : null;

function diff_name(doc) { //{{{
  DIFF_X.xydiff_collect(doc).forEach(e => {
    if (e.parent != null && !e.node.hasAttribute('id') && !e.node.hasAttribute('eid')) {
      e.node.setAttribute('eid', e.key);
    }
  });
  return doc;
} //}}}

// the block of every core element of doc (drawn, metrics from
// get_svg_metrics): key → [first, last] row, with all its core descendants
function diff_spans(metrics, doc) { //{{{
  const span = new Map(); // eid → [first, last] row
  (metrics.pos_matrix || []).forEach((row, r) => {
    (row || []).forEach(s => {
      if (!s || s.eid == null) return;
      const sp = span.get(s.eid);
      if (sp) { sp[0] = Math.min(sp[0], r); sp[1] = Math.max(sp[1], r); }
      else span.set(s.eid, [r, r]);
    });
  });
  const all = DIFF_X.xydiff_collect(doc);
  const total = new Map();
  const walk = (key) => {
    const e = all.get(key);
    let sp = span.get(key) ? span.get(key).slice() : null;
    e.children.forEach(c => {
      const cs = walk(c);
      if (cs) sp = sp ? [Math.min(sp[0], cs[0]), Math.max(sp[1], cs[1])] : cs.slice();
    });
    total.set(key, sp);
    return sp;
  };
  walk(doc.documentElement.localName);
  return { all, total, own: span };
} //}}}

// rows of every core element of doc; with content, only the rows of its core
// children (the inside of a branch)
function diff_heights(metrics, doc) { //{{{
  const { all, total } = diff_spans(metrics, doc);
  const rows = (sp) => sp ? sp[1] - sp[0] + 1 : 0;
  return {
    rows: (key) => rows(total.get(key)),
    content: (key) => { // the rows of the children only
      let sp = null;
      all.get(key).children.forEach(c => {
        const cs = total.get(c);
        if (cs) sp = sp ? [Math.min(sp[0], cs[0]), Math.max(sp[1], cs[1])] : cs.slice();
      });
      return rows(sp);
    }
  };
} //}}}

// the placeholder nodes for e (an entry of xydiff_collect), in doc; their
// ids go into marks with the kind of change
function diff_placeholder(doc, e, heights, marks, kind) { //{{{
  const empties = (n) => Array.from({ length: n }, (_, i) => {
    const em = doc.createElementNS(DIFF_NS, 'empty');
    em.setAttribute('id', 'ph-' + e.key + '-' + i);
    marks.set('ph-' + e.key + '-' + i, kind);
    return em;
  });
  if (DIFF_BRANCH.has(e.type)) {
    const br = doc.createElementNS(DIFF_NS, e.type);
    br.setAttribute('eid', 'ph-' + e.key);
    marks.set('ph-' + e.key, kind);
    empties(heights.content(e.key)).forEach(em => br.appendChild(em));
    return [br];
  }
  return empties(Math.max(1, heights.rows(e.key)));
} //}}}

function diff_pad(old_doc, new_doc, old_heights, new_heights) { //{{{
  const od = old_doc.cloneNode(true), nd = new_doc.cloneNode(true);
  const o = DIFF_X.xydiff_collect(od), n = DIFF_X.xydiff_collect(nd);
  const changes = DIFF_X.xydiff_compare(od, nd);
  const moved = new Set(changes.filter(c => c.op == 'move').map(c => c.key));
  // eid → add, delete, move (placeholders, the rows of the change on both sides) or update;
  // inserted elements are marked themselves too, for the inserts inside a moved block
  const marks = new Map(changes.filter(c => c.op == 'update').map(c => [c.key, 'update']));
  changes.filter(c => c.op == 'insert').forEach(c => marks.set(c.key, 'add'));
  const only_new = (k) => !o.has(k) || moved.has(k); // inserted or moved: on the left it is a placeholder
  const only_old = (k) => !n.has(k) || moved.has(k); // deleted or moved: on the right it is a placeholder
  const covered = (all, k, test) => { // an ancestor already has a placeholder
    for (let p = all.get(k).parent; p != null && all.get(p).parent != null; p = all.get(p).parent) {
      if (test(p)) return true;
    }
    return false;
  };
  const insert = (parent, before, nodes) => nodes.forEach(x => parent.insertBefore(x, before));

  // left: in the order of the new model, so that after is already in place
  const left = new Map(); // key → last placeholder node
  n.forEach(ne => {
    if (ne.parent == null || !only_new(ne.key) || covered(n, ne.key, only_new)) return;
    const after = ne.pos > 0 ? n.get(ne.parent).children[ne.pos - 1] : undefined;
    let parent, before;
    if (after !== undefined) {
      const ref = left.get(after) || o.get(after).node;
      parent = ref.parentNode;
      before = ref.nextElementSibling;
    } else {
      const op = o.get(ne.parent);
      const first = op.children.length > 0 ? o.get(op.children[0]).node : null;
      parent = first ? first.parentNode : op.node;
      before = first;
    }
    // the old-only things of the gap come first
    while (before && o.has(diff_key_of(before)) && only_old(diff_key_of(before))) before = before.nextElementSibling;
    const ph = diff_placeholder(od, ne, new_heights, marks, moved.has(ne.key) ? 'move' : 'add');
    insert(parent, before, ph);
    left.set(ne.key, ph[ph.length - 1]);
  });

  // right: in the order of the old model, directly after the previous old sibling.
  // Deleted elements inside a moved block get theirs inside the block, where
  // it is now (only the top of a deleted subtree)
  const right = new Map();
  o.forEach(oe => {
    if (oe.parent == null || !only_old(oe.key)) return;
    if (n.has(oe.key) ? covered(o, oe.key, only_old) : covered(o, oe.key, k => !n.has(k))) return;
    const prev = oe.pos > 0 ? o.get(oe.parent).children[oe.pos - 1] : undefined;
    let parent, before;
    if (prev !== undefined) {
      const ref = right.get(prev) || n.get(prev).node;
      parent = ref.parentNode;
      before = ref.nextElementSibling;
    } else {
      const np = n.get(oe.parent);
      const first = np.children.length > 0 ? n.get(np.children[0]).node : null;
      parent = first ? first.parentNode : np.node;
      before = first;
    }
    const ph = diff_placeholder(nd, oe, old_heights, marks, moved.has(oe.key) ? 'move' : 'delete');
    insert(parent, before, ph);
    right.set(oe.key, ph[ph.length - 1]);
  });
  return [od, nd, marks, moved, changes];
} //}}}

// label entries for the 'Diff' column (type move) of draw_extended_columns:
// one per moved element, with the block it was in (from, rows of the padded
// old drawing) and the block it is in now (to, padded new drawing)
function diff_move_labels(old_metrics, new_metrics, old_padded, new_padded, moved) { //{{{
  const o = diff_spans(old_metrics, old_padded).total, n = diff_spans(new_metrics, new_padded).total;
  const res = [];
  moved.forEach(key => {
    const from = o.get(key), to = n.get(key);
    if (!from || !to) return;
    res.push({ row: from[0] + 1, element_id: key, label: [{ column: 'Diff', type: 'move', value: { from, to } }] });
  });
  return res;
} //}}}

// the detail columns: a mark where a category of an updated element changed. In
// the order of the document (parameters with the arguments inside, code), the
// less important annotations and documentation last
const DIFF_DETAIL = ['Parameters', 'Arguments', 'Code', 'Annotations', 'Documentation'];
// what the column shows where its category changed
const DIFF_DETAIL_MARK = { 'Parameters': 'P', 'Arguments': 'A', 'Code': 'C', 'Annotations': 'An', 'Documentation': 'Do' };

// the detail column of a part of an update (its path), undefined for the
// attributes of the core element; text() is the code of a manipulate
function diff_category(path) { //{{{
  const top = path.split('/')[0].replace(/\[\d+\]$/, '');
  if (top == 'parameters') { return /^parameters(\[\d+\])?\/arguments/.test(path) ? 'Arguments' : 'Parameters'; }
  return { 'code': 'Code', 'text()': 'Code', 'annotations': 'Annotations', 'documentation': 'Documentation' }[top];
} //}}}

// whether the core element node has the category at all (a manipulate has no
// parameters, its code is its text)
function diff_detail_has(node, category) { //{{{
  const kid = (n, name) => n ? Array.from(n.children).find(c => c.localName == name) : undefined;
  switch (category) {
    case 'Parameters':    return !!kid(node, 'parameters');
    case 'Arguments':     return !!kid(kid(node, 'parameters'), 'arguments');
    case 'Code':          return !!kid(node, 'code') || (node.localName == 'manipulate' && node.textContent.trim() != '');
    case 'Annotations':   return !!kid(node, 'annotations');
    case 'Documentation': return !!kid(node, 'documentation');
  }
  return false;
} //}}}

// label entries for the detail columns: a mark in the row of every updated
// element (padded new drawing) for each category it has, type diff-detail
// where the category changed, diff-detail-same (light gray) where not.
// The first entry has no values, it only fixes the order of the columns:
// ID and Label of the theme first, then the detail columns.
// Returns { labels, details }: details is key → category → parts of the update
function diff_detail_labels(new_metrics, new_padded, changes) { //{{{
  const { all, own, total } = diff_spans(new_metrics, new_padded);
  const details = new Map();
  const labels = [{ row: 1, element_id: '', label: [{ column: 'ID' }, { column: 'Label' }].concat(DIFF_DETAIL.map(column => ({ column, type: 'diff-detail' }))) }];
  changes.filter(c => c.op == 'update').forEach(c => {
    const sp = own.get(c.key) || total.get(c.key);
    if (!sp) return;
    const d = {};
    c.parts.forEach(p => {
      const cat = diff_category(p.path);
      if (cat) { (d[cat] = d[cat] || []).push(p); }
    });
    if (!DIFF_DETAIL.some(cat => d[cat])) return;
    details.set(c.key, d);
    const cats = DIFF_DETAIL.filter(cat => d[cat] || diff_detail_has(all.get(c.key).node, cat));
    labels.push({ row: sp[0] + 1, element_id: c.key, label: cats.map(column => ({
      column, type: d[column] ? 'diff-detail' : 'diff-detail-same', value: DIFF_DETAIL_MARK[column]
    })) });
  });
  return { labels, details };
} //}}}

// while the mouse is over a mark of the detail columns (in container), a
// uidash dialogue (uidash_dialogue.js) shows the changes: old and new value
// of the atomic parts, the written summary of the others
function diff_detail_dialog(container, details) { //{{{
  let dialog = $('ui-dialogue.diff-dialog');
  if (dialog.length == 0) {
    dialog = $('<ui-dialogue class="diff-dialog"><ui-dialogue-content></ui-dialogue-content></ui-dialogue>').appendTo('body');
  }
  container.off('.diffdetail');
  container.on('mouseover.diffdetail', 'svg.labelscolumn text.label.diff-detail', (ev) => {
    const t = $(ev.currentTarget);
    const column = t.attr('label-column');
    const parts = (details.get(t.attr('element-id')) || {})[column];
    if (!parts) return;
    const content = dialog.children('ui-dialogue-content').empty();
    content.append($('<h4></h4>').text(column + ' of ' + t.attr('element-id')));
    // the path inside the category: label, not parameters/label
    const inside = (path) => path.replace(/^(parameters(\[\d+\])?\/arguments|parameters|code|annotations|documentation)(\[\d+\])?\/?/, '');
    parts.forEach(p => {
      const item = $('<div class="diff-part"></div>').appendTo(content);
      item.append($('<div class="diff-path"></div>').text((p.kind + ' ' + inside(p.path)).trim()));
      if (p.summary) {
        item.append($('<ul></ul>').append(p.summary.map(l => $('<li></li>').text(l))));
      } else {
        if (p.old !== undefined) { item.append($('<pre class="diff-old"></pre>').text(p.old)); }
        if (p.new !== undefined) { item.append($('<pre class="diff-new"></pre>').text(p.new)); }
      }
    });
    uidash_dialogue(dialog, t);
  });
  container.on('mouseout.diffdetail', 'svg.labelscolumn text.label.diff-detail', () => {
    uidash_dialogue_close(dialog);
  });
} //}}}

// while the mouse is in a row (anything with element-row: symbols, stripes,
// labels) of area, the move arrows whose blocks contain the row get the class
// active (wfadaptor_extended_columns.js: move-rows = from first, last, to first, last)
function diff_move_active(area) { //{{{
  // only the outermost elements, events bubble through the others anyway
  area = area.filter((_, e) => !area.toArray().some(o => o !== e && o.contains(e)));
  const arrows = () => area.find('g.move-arrow');
  area.off('.diffmove');
  area.on('mouseover.diffmove', '[element-row]', (ev) => {
    const r = parseInt($(ev.currentTarget).attr('element-row'));
    arrows().each((_, g) => {
      const [a, b, c, d] = $(g).attr('move-rows').split(' ').map(Number);
      $(g).toggleClass('active', (r >= a && r <= b) || (r >= c && r <= d));
    });
  });
  area.on('mouseout.diffmove', '[element-row]', () => { arrows().removeClass('active'); });
} //}}}

// the kind of change of every row (add, delete, move, update or undefined),
// from get_svg_metrics() of both padded drawings and the marks of diff_pad.
// A placeholder covers the rows of what it stands for on the other side; an
// update only colours rows that nothing else does
function diff_rows(old_metrics, new_metrics, marks) { //{{{
  const rank = { update: 1, move: 2, add: 3, delete: 3 }; // an add/delete inside a moved block wins
  const rows = [];
  [old_metrics, new_metrics].forEach(m => (m.pos_matrix || []).forEach((row, r) => (row || []).forEach(s => {
    const kind = s && s.eid != null ? marks.get(s.eid) : undefined;
    if (kind && (!rows[r] || rank[kind] > rank[rows[r]])) rows[r] = kind;
  })));
  return rows;
} //}}}

// one set of label rows for both padded drawings (the labels draw_labels gets):
// a row has the labels of the new model, or of the old model where the new
// one only has a placeholder (deleted, or moved away)
function diff_labels(old_labels, new_labels) { //{{{
  const real = (l) => !String(l.element_id).startsWith('ph-');
  const rows = new Set(new_labels.filter(real).map(l => l.row));
  return new_labels.filter(real).concat(old_labels.filter(l => real(l) && !rows.has(l.row)));
} //}}}

// the <description> of a model or testset (a parsed document), as a document
// of its own; undefined if there is none
function diff_description(doc) { //{{{
  const desc = doc.documentElement.localName == 'description' ? doc.documentElement : doc.getElementsByTagNameNS(DIFF_NS, 'description')[0];
  if (!desc) { return undefined; }
  return new DOMParser().parseFromString(new XMLSerializer().serializeToString(desc), 'application/xml');
} //}}}

// draw_labels of a WfAdaptor only keeps its arguments (graphrealization.labels):
// both drawings of a diff share one set of label rows, which diff_draw draws
function diff_keep_labels(graphrealization) { //{{{
  graphrealization.draw_labels = (max,labels,dimensions,striped) => {
    graphrealization.labels = { max, labels, dimensions, striped };
  };
  return graphrealization;
} //}}}

// old_doc and new_doc (<description> documents, not changed) drawn by gold and
// gnew, row by row aligned. Both are WfAdaptors with a loaded theme (diffs are
// drawn in the extended theme) and diff_keep_labels; the label columns ('Diff'
// first) go into the label container of gnew, after its drawing. The stripes
// of both drawings and of the label columns get the class diff-KIND (add,
// delete, move, update) of the change in their row.
// Returns { old, new, marks, moved }: the padded documents, eid → kind of
// change, the moved keys
function diff_draw(gold, gnew, old_doc, new_doc) { //{{{
  // set_description marks up the document it gets, so it always gets a copy
  const draw = (g, doc) => g.set_description($(doc.cloneNode(true)), true);
  const od = diff_name(old_doc.cloneNode(true)), nd = diff_name(new_doc.cloneNode(true));

  // the originals give the heights, the padded copies are what stays. The
  // placeholders of the old side cover what the new side shows, which has
  // placeholders too (deletes inside a moved block): so the new side is padded
  // and drawn once before, and gives the heights from that
  draw(gold, od);
  draw(gnew, nd);
  const hold = diff_heights(gold.get_svg_metrics(), od);
  const pre = diff_pad(od, nd, hold, diff_heights(gnew.get_svg_metrics(), nd))[1];
  draw(gnew, pre);
  const hnew = diff_heights(gnew.get_svg_metrics(), pre);
  const [pod, pnd, marks, moved, changes] = diff_pad(od, nd, hold, hnew);
  draw(gold, pod);
  draw(gnew, pnd);
  const mold = gold.get_svg_metrics(), mnew = gnew.get_svg_metrics();

  // the same rows on both sides, so one set of label columns after model 2;
  // the 'Diff' column (arrows for the moves) first, then the detail columns
  const l = gnew.labels;
  const detail = diff_detail_labels(mnew, pnd, changes);
  const labels = diff_move_labels(mold, mnew, pod, pnd, moved).concat(detail.labels, diff_labels(gold.labels.labels, l.labels));
  draw_extended_columns(gnew, l.max, labels, l.dimensions, l.striped);
  diff_detail_dialog(gnew.illustrator.svg.label_container, detail.details);
  diff_move_active(gold.illustrator.svg.container.add(gnew.illustrator.svg.container).add(gnew.illustrator.svg.label_container));

  const stripes = gold.illustrator.svg.container.add(gnew.illustrator.svg.container).add(gnew.illustrator.svg.label_container);
  diff_rows(mold, mnew, marks).forEach((kind, row) => {
    if (kind) { stripes.find('rect.stripe[element-row=' + row + ']').addClass('diff-' + kind); }
  });
  return { old: pod, new: pnd, marks, moved, changes };
} //}}}

if (typeof module != 'undefined' && module.exports) {
  module.exports = { diff_name, diff_heights, diff_pad, diff_labels, diff_rows, diff_move_labels, diff_category, diff_detail_has, diff_detail_labels, diff_description, diff_keep_labels, diff_draw };
}
