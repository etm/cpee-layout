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
// wfadaptor_diff_xy.js
//
// The difference between two CPEE models (<description>), as XML.
//
//   xydiff_compare(old_doc, new_doc)   → list of changes
//   xydiff_xml(changes, old_name, new_name) → the XML diff as a string
//
// Insert, delete and move only look at the core elements: the ones with an id
// or eid (call, manipulate, parallel, parallel_branch, choose, alternative,
// otherwise, loop, ...). They are matched by their id/eid. A core element
// whose parent (the nearest core ancestor, or the root) is a different one is
// moved; inside the same parent, the longest common subsequence (weighted by
// the size of the subtrees, so that small elements move rather than big ones)
// stays, everything else is moved.
//
// Everything below a core element, up to the next core elements, is its
// content, split into parts that are added, removed or changed:
// - atomic parts, with their old and new value: the attributes of the core
//   element (@endpoint, @condition, ...), its text (text(), the code of a
//   manipulate), and below the EXPAND elements every child, at any depth
//   (code/prepare, code/finalize, parameters/label, parameters/arguments/to,
//   ...) with its attributes (code/finalize/@output). The value of a child
//   with elements inside is their XML.
// - the other children of the core element (annotations, documentation, ...)
//   as a whole, with a written summary of what changed inside: one line per
//   added, removed or changed element or attribute.
//
// Output:
//   <diff old="model.xml" new="model-new1.xml">
//     <delete id="a4" type="call"/>
//     <move id="a1" type="call" from-parent="description" to-parent="description" after="e1"/>
//     <insert id="a5" type="call" parent="description" after="e4"/>
//     <update id="a2" type="call">
//       <changed path="@endpoint" old="bookHotel" new="bookHotel2"/>
//       <changed path="code/finalize" old="data.x = 1" new="data.x = 2"/>
//       <added path="parameters/arguments/from" new="!data.from"/>
//       <changed path="annotations">
//         changed _shifting/_shifting_type from "Duration" to "Fixed"
//       </changed>
//     </update>
//   </diff>
// The new place of an inserted or moved element is its parent and the core
// sibling in front of it (after, missing for the first child); from-parent
// is only for the reader. A delete removes the whole subtree, so core
// elements inside a deleted one are not listed. Core elements inside an
// inserted one are, with the inserted element as their parent.
//

'use strict';

// core elements of the cpee schema (the elements that have an id or eid in
// themes/preset/rngs); elements with an id or eid attribute are core anyway
const CORE = new Set([
  'call', 'manipulate', 'parallel', 'parallel_branch', 'choose', 'alternative',
  'otherwise', 'loop', 'critical', 'stop', 'terminate', 'escape', 'empty',
  'wait_for_signal'
]);
// content elements whose children are compared one by one
const EXPAND = new Set(['code', 'parameters', 'arguments']);

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;

const elements = (node) => Array.from(node.childNodes).filter(n => n.nodeType == ELEMENT_NODE);
const is_core = (node) => CORE.has(node.localName) || node.hasAttribute('id') || node.hasAttribute('eid');
const own_text = (node) => Array.from(node.childNodes)
  .filter(n => n.nodeType == TEXT_NODE || n.nodeType == CDATA_SECTION_NODE)
  .map(n => n.nodeValue).join('');

// all core elements of a model: key → { key, node, type, parent, pos, children, size }
// Elements without id/eid get a key from their parent and position.
function collect(doc) { //{{{
  const root = doc.documentElement;
  const all = new Map();
  const top = { key: root.localName, node: root, type: root.localName, parent: null, pos: 0, children: [], size: 0 };
  all.set(top.key, top);

  const unique = (key) => {
    if (!all.has(key)) return key;
    let i = 2;
    while (all.has(key + '#' + i)) i++;
    return key + '#' + i;
  };
  // the core elements below node, through non-core elements
  const walk = (node, parent) => {
    let size = 0;
    elements(node).forEach(child => {
      size++;
      if (is_core(child)) {
        const named = child.getAttribute('id') || child.getAttribute('eid');
        const key = unique(named || parent.key + '/' + child.localName + '[' + parent.children.length + ']');
        const entry = { key, node: child, type: child.localName, parent: parent.key, pos: parent.children.length, children: [], size: 0 };
        all.set(key, entry);
        parent.children.push(key);
        entry.size = walk(child, entry);
        size += entry.size;
      } else {
        size += walk(child, parent);
      }
    });
    return size;
  };
  top.size = walk(root, top);
  return all;
} //}}}

// node as a string, without whitespace-only text, comments and core elements,
// attributes sorted
function canon(node) { //{{{
  if (node.nodeType == TEXT_NODE || node.nodeType == CDATA_SECTION_NODE) {
    return node.nodeValue.trim() == '' ? '' : escape(node.nodeValue);
  }
  if (node.nodeType != ELEMENT_NODE || is_core(node)) return '';
  const attrs = Array.from(node.attributes)
    .filter(a => a.name != 'xmlns' && !a.name.startsWith('xmlns:'))
    .map(a => ' ' + a.localName + '="' + escape(a.value) + '"').sort().join('');
  return '<' + node.localName + attrs + '>' + Array.from(node.childNodes).map(canon).join('') + '</' + node.localName + '>';
} //}}}

// attributes without namespace declarations (and without id/eid: the key)
const plain_attributes = (node) => Array.from(node.attributes)
  .filter(a => a.name != 'id' && a.name != 'eid' && a.name != 'xmlns' && !a.name.startsWith('xmlns:'));
// own text, '' if only whitespace
const text_value = (node) => own_text(node).trim() == '' ? '' : own_text(node);

// the content parts of a core element: path → { value } for atomic parts,
// { cmp, node } for the others (compared by cmp, summarized from node)
function parts(core) { //{{{
  const res = new Map();
  const add = (path, part) => {
    let p = path, i = 2;
    while (res.has(p)) p = path + '[' + (i++) + ']';
    res.set(p, part);
    return p;
  };
  const attrs = (node, prefix) => plain_attributes(node).forEach(a => add(prefix + '@' + a.localName, { value: a.value }));
  const walk = (node, prefix) => {
    elements(node).forEach(child => {
      if (is_core(child)) return;
      if (EXPAND.has(child.localName)) {
        const p = add(prefix + child.localName, { value: text_value(child) });
        attrs(child, p + '/');
        walk(child, p + '/');
      } else if (prefix != '') { // inside an EXPAND element: atomic
        const inner = elements(child).length > 0 ? Array.from(child.childNodes).map(canon).join('') : text_value(child);
        const p = add(prefix + child.localName, { value: inner });
        attrs(child, p + '/');
      } else {
        add(child.localName, { cmp: canon(child), node: child });
      }
    });
  };
  attrs(core, '');
  if (text_value(core) != '') add('text()', { value: text_value(core) });
  walk(core, '');
  return res;
} //}}}

// the elements and attributes below node: path (relative to node) → value;
// the value of an element is its text, if it has no elements inside
function flatten(node) { //{{{
  const res = new Map();
  const walk = (node, path) => {
    const at = (s) => path == '' ? s : path + '/' + s;
    plain_attributes(node).forEach(a => res.set(at('@' + a.localName), a.value));
    const kids = elements(node);
    if (kids.length == 0) {
      if (path != '' || text_value(node) != '') res.set(path == '' ? '.' : path, text_value(node).trim());
      return;
    }
    const seen = {};
    kids.forEach(k => {
      seen[k.localName] = (seen[k.localName] || 0) + 1;
      walk(k, at(k.localName + (seen[k.localName] > 1 ? '[' + seen[k.localName] + ']' : '')));
    });
  };
  walk(node, '');
  return res;
} //}}}

// the written summary of the changes from o to n (nodes, or undefined if missing)
function summarize(o, n) { //{{{
  const q = (v) => JSON.stringify(v);
  const of = o ? flatten(o) : new Map(), nf = n ? flatten(n) : new Map();
  const lines = [];
  new Set([...of.keys(), ...nf.keys()]).forEach(path => {
    const a = of.get(path), b = nf.get(path);
    if (a === undefined) lines.push('added ' + path + (b != '' ? ' ' + q(b) : ''));
    else if (b === undefined) lines.push('removed ' + path + (a != '' ? ' ' + q(a) : ''));
    else if (a != b) lines.push('changed ' + path + ' from ' + q(a) + ' to ' + q(b));
  });
  return lines.length > 0 ? lines : ['changed the order']; // the same elements, in another order
} //}}}

// longest common subsequence of a and b, weighted: the keys of a that stay
function lcs(a, b, weight) { //{{{
  const n = a.length, m = b.length;
  const t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i][j] = a[i] == b[j] ? weight(a[i]) + t[i + 1][j + 1] : Math.max(t[i + 1][j], t[i][j + 1]);
    }
  }
  const stay = new Set();
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] == b[j]) { stay.add(a[i]); i++; j++; }
    else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  }
  return stay;
} //}}}

function xydiff_compare(old_doc, new_doc) { //{{{
  const o = collect(old_doc);
  const n = collect(new_doc);
  const changes = [];
  const after = (all, e) => e.pos > 0 ? all.get(e.parent).children[e.pos - 1] : undefined;

  // in document order of the old model, only the top of deleted subtrees
  o.forEach(e => {
    if (e.parent == null || n.has(e.key) || !n.has(e.parent)) return;
    changes.push({ op: 'delete', key: e.key, type: e.type });
  });

  // moved: other parent, or not in the lcs of the common children
  const stay = new Set();
  o.forEach(oe => {
    const ne = n.get(oe.key);
    if (!ne) return;
    const same = (k) => n.has(k) && o.has(k) && n.get(k).parent == oe.key && o.get(k).parent == oe.key;
    lcs(oe.children.filter(same), ne.children.filter(same), k => 1 + n.get(k).size).forEach(k => stay.add(k));
  });
  // in document order of the new model: inserts, moves, and updates (an
  // element that moved and changed has its update right after the move)
  n.forEach(ne => {
    const oe = o.get(ne.key);
    if (!oe) {
      changes.push({ op: 'insert', key: ne.key, type: ne.type, parent: ne.parent, after: after(n, ne) });
      return;
    }
    if (ne.parent != null && (oe.parent != ne.parent || !stay.has(ne.key))) {
      changes.push({
        op: 'move', key: ne.key, type: ne.type,
        from_parent: oe.parent, to_parent: ne.parent, after: after(n, ne)
      });
    }
    const upd = update(oe, ne);
    if (upd) changes.push(upd);
  });
  return changes;
} //}}}

// the changed content parts of a core element, or undefined: { kind (added,
// removed, changed), path, old, new } for atomic parts, { kind, path, summary
// (lines) } for the others
function update(oe, ne) { //{{{
  const res = [];
  const op = parts(oe.node), np = parts(ne.node);
  new Set([...op.keys(), ...np.keys()]).forEach(path => {
    const o = op.get(path), n = np.get(path);
    const kind = !o ? 'added' : !n ? 'removed' : 'changed';
    if (kind == 'changed' && (o.node ? o.cmp == n.cmp : o.value == n.value)) return;
    if ((o || n).node) {
      res.push({ kind, path, summary: summarize(o && o.node, n && n.node) });
    } else {
      res.push({ kind, path, old: o && o.value, new: n && n.value });
    }
  });
  // same id, other element (e.g. call → manipulate)
  const old_type = oe.type != ne.type ? oe.type : undefined;
  if (old_type || res.length > 0) {
    return { op: 'update', key: ne.key, type: ne.type, old_type, parts: res };
  }
} //}}}

// for others that work with the same keys (wfadaptor_diff_render.js)
const xydiff_collect = collect;

function escape(s) { //{{{
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
} //}}}

function xydiff_xml(changes, old_name, new_name) { //{{{
  // values can span lines (code): kept in the attribute as character references
  const attr = (name, value) => value === undefined ? '' : ' ' + name + '="' +
    escape(value).replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;') + '"';
  const ident = (c) => attr(/^[^/]*$/.test(c.key) ? 'id' : 'key', c.key) + attr('type', c.type);
  let out = '<diff' + attr('old', old_name) + attr('new', new_name) + '>\n';
  changes.forEach(c => {
    switch (c.op) {
      case 'delete':
        out += '  <delete' + ident(c) + '/>\n';
        break;
      case 'insert':
        out += '  <insert' + ident(c) + attr('parent', c.parent) + attr('after', c.after) + '/>\n';
        break;
      case 'move':
        out += '  <move' + ident(c) + attr('from-parent', c.from_parent) +
               attr('to-parent', c.to_parent) + attr('after', c.after) + '/>\n';
        break;
      case 'update':
        out += '  <update' + ident(c) + attr('old-type', c.old_type) + '>\n';
        c.parts.forEach(p => {
          if (p.summary) {
            out += '    <' + p.kind + attr('path', p.path) + '>\n' +
                   p.summary.map(l => '      ' + escape(l).replace(/&quot;/g, '"') + '\n').join('') +
                   '    </' + p.kind + '>\n';
          } else {
            out += '    <' + p.kind + attr('path', p.path) + attr('old', p.old) + attr('new', p.new) + '/>\n';
          }
        });
        out += '  </update>\n';
        break;
    }
  });
  return out + '</diff>\n';
} //}}}

if (typeof module != 'undefined' && module.exports) {
  module.exports = { xydiff_compare, xydiff_xml, xydiff_collect, CORE, EXPAND };
}
