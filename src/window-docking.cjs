'use strict';

function overlap(startA, lengthA, startB, lengthB) {
  return Math.min(startA + lengthA, startB + lengthB) - Math.max(startA, startB);
}

function areDocked(a, b, tolerance = 2) {
  const horizontalOverlap = overlap(a.x, a.width, b.x, b.width);
  const verticalOverlap = overlap(a.y, a.height, b.y, b.height);
  return (horizontalOverlap > 8 && (
    Math.abs(a.y + a.height - b.y) <= tolerance || Math.abs(b.y + b.height - a.y) <= tolerance
  )) || (verticalOverlap > 8 && (
    Math.abs(a.x + a.width - b.x) <= tolerance || Math.abs(b.x + b.width - a.x) <= tolerance
  ));
}

function nearestAlignment(value, candidates, threshold) {
  let best = { value, distance: 0 };
  let found = false;
  for (const candidate of candidates) {
    const distance = Math.abs(value - candidate);
    if (distance <= threshold && (!found || distance < best.distance)) {
      best = { value: candidate, distance };
      found = true;
    }
  }
  return best;
}

function snapBounds(bounds, targets, threshold = 12, stackOverlap = 0) {
  let best = null;
  for (const target of targets) {
    if (!target.bounds) continue;
    const other = target.bounds;
    const horizontalOverlap = overlap(bounds.x, bounds.width, other.x, other.width);
    const verticalOverlap = overlap(bounds.y, bounds.height, other.y, other.height);
    const candidates = [];
    if (horizontalOverlap > 8) {
      candidates.push(
        { x: bounds.x, y: other.y - bounds.height + stackOverlap, distance: Math.abs(bounds.y - (other.y - bounds.height + stackOverlap)) },
        { x: bounds.x, y: other.y + other.height - stackOverlap, distance: Math.abs(bounds.y - (other.y + other.height - stackOverlap)) },
      );
    }
    if (verticalOverlap > 8) {
      candidates.push(
        { x: other.x - bounds.width + stackOverlap, y: bounds.y, distance: Math.abs(bounds.x - (other.x - bounds.width + stackOverlap)) },
        { x: other.x + other.width - stackOverlap, y: bounds.y, distance: Math.abs(bounds.x - (other.x + other.width - stackOverlap)) },
      );
    }
    for (const candidate of candidates) {
      if (candidate.distance > threshold) continue;
      const verticalMove = candidate.x === bounds.x;
      const alignment = verticalMove
        ? nearestAlignment(bounds.x, [other.x, other.x + other.width - bounds.width], threshold)
        : nearestAlignment(bounds.y, [other.y, other.y + other.height - bounds.height], threshold);
      const snapped = verticalMove
        ? { ...bounds, x: alignment.value, y: candidate.y }
        : { ...bounds, x: candidate.x, y: alignment.value };
      const score = candidate.distance + alignment.distance;
      if (!best || score < best.score) best = { bounds: snapped, target: target.id, score };
    }
  }
  return best;
}

function linkKey(a, b) {
  return [a, b].sort().join('|');
}

class WindowDocking {
  constructor(windows, threshold = 12, boundsFor = (id, bounds) => bounds, stackOverlap = 0) {
    this.windows = windows;
    this.threshold = threshold;
    this.boundsFor = boundsFor;
    this.stackOverlap = stackOverlap;
    this.links = new Set();
    this.lastBounds = new Map();
    this.expectedPositions = new Map();
    this.activeMoves = new Map();
  }

  visibleBounds(id, window = this.windows[id], position = null) {
    const bounds = window.getBounds();
    return this.boundsFor(id, position ? { ...bounds, ...position } : bounds);
  }

  targets(exclude = []) {
    const omitted = new Set(exclude);
    return Object.entries(this.windows).flatMap(([id, window]) => {
      if (omitted.has(id) || !window || window.isDestroyed()) return [];
      return [{ id, bounds: this.visibleBounds(id, window) }];
    });
  }

  attachExisting(id) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const bounds = this.visibleBounds(id, window);
    this.lastBounds.set(id, bounds);
    for (const target of this.targets([id])) {
      if (areDocked(bounds, target.bounds)) this.links.add(linkKey(id, target.id));
    }
  }

  detach(id) {
    for (const link of [...this.links]) {
      if (link.split('|').includes(id)) this.links.delete(link);
    }
    const timer = this.activeMoves.get(id);
    if (timer && typeof timer !== 'string') clearTimeout(timer);
    this.activeMoves.delete(id);
    this.lastBounds.delete(id);
    this.expectedPositions.delete(id);
  }

  group(id) {
    const group = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const link of this.links) {
        const [a, b] = link.split('|');
        if (group.has(a) && !group.has(b)) { group.add(b); changed = true; }
        if (group.has(b) && !group.has(a)) { group.add(a); changed = true; }
      }
    }
    return group;
  }

  setNativePosition(id, x, y) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return false;
    const current = window.getBounds();
    this.expectedPositions.delete(id);
    if (current.x === x && current.y === y) {
      this.lastBounds.set(id, current);
      return false;
    }
    this.expectedPositions.set(id, { x, y });
    const target = this.visibleBounds(id, window, { x, y });
    this.lastBounds.set(id, target);
    // Reassert the size while moving. On fractional-DPI displays a plain
    // setPosition() makes Chromium grow the native window a little on every
    // move, which leaves an ever larger unpainted black band under the skin.
    window.setBounds({ x, y, width: target.width, height: target.height }, false);
    return true;
  }

  beginMove(id) {
    if (id !== 'main') {
      for (const link of [...this.links]) {
        if (link.split('|').includes(id)) this.links.delete(link);
      }
    }
    if (this.activeMoves.has(id)) return;
    this.activeMoves.set(id, null);
  }

  beginExplicitMove(id) {
    this.beginMove(id);
    this.activeMoves.set(id, 'explicit');
  }

  endMoveSoon(id) {
    const existing = this.activeMoves.get(id);
    if (existing) clearTimeout(existing);
    this.activeMoves.set(id, setTimeout(() => this.finishMove(id), 160));
  }

  finishMove(id, position = null) {
    const timer = this.activeMoves.get(id);
    if (timer && typeof timer !== 'string') clearTimeout(timer);
    this.activeMoves.delete(id);
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const current = this.visibleBounds(id, window, position);

    if (id === 'main') {
      this.lastBounds.set('main', current);
      return;
    }

    const snapped = snapBounds(current, this.targets([id]), this.threshold, this.stackOverlap);
    this.lastBounds.set(id, current);
    if (snapped) {
      this.setNativePosition(id, snapped.bounds.x, snapped.bounds.y);
      this.links.add(linkKey(id, snapped.target));
    }
  }

  handleMove(id, position = null) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const explicit = Boolean(position && this.activeMoves.get(id) === 'explicit');
    if (!position && this.activeMoves.get(id) === 'explicit') return;
    const current = this.visibleBounds(id, window, position);
    if (!explicit) {
      const expected = this.expectedPositions.get(id);
      if (expected && expected.x === current.x && expected.y === current.y) {
        this.expectedPositions.delete(id);
        this.lastBounds.set(id, current);
        return;
      }
    }
    this.expectedPositions.delete(id);
    const previous = this.lastBounds.get(id);
    if (previous && previous.x === current.x && previous.y === current.y) return;

    if (id === 'main') {
      const group = this.group('main');
      const deltaX = current.x - (previous?.x ?? current.x);
      const deltaY = current.y - (previous?.y ?? current.y);
      this.lastBounds.set('main', current);
      if (deltaX === 0 && deltaY === 0) return;
      for (const follower of group) {
        if (follower === 'main') continue;
        const followerWindow = this.windows[follower];
        if (!followerWindow || followerWindow.isDestroyed()) continue;
        const oldBounds = this.lastBounds.get(follower) || followerWindow.getBounds();
        this.setNativePosition(follower, oldBounds.x + deltaX, oldBounds.y + deltaY);
      }
      return;
    }

    if (!explicit) {
      this.beginMove(id);
      this.endMoveSoon(id);
    }
    // Explicit pointer drags snap only on pointer release, never on an inactivity timer.
    this.lastBounds.set(id, current);
  }
}

module.exports = { WindowDocking, areDocked, snapBounds, linkKey };
