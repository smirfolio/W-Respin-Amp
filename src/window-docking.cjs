'use strict';

function overlap(startA, lengthA, startB, lengthB) {
  return Math.min(startA + lengthA, startB + lengthB) - Math.max(startA, startB);
}

function edgeTouching(endA, startB, tolerance, stackOverlap) {
  return Math.abs(endA - stackOverlap - startB) <= tolerance
    || Math.abs(endA - startB) <= tolerance;
}

function areDocked(a, b, tolerance = 2, stackOverlap = 0) {
  const horizontalOverlap = overlap(a.x, a.width, b.x, b.width);
  const verticalOverlap = overlap(a.y, a.height, b.y, b.height);
  return (horizontalOverlap > 8 && (
    edgeTouching(a.y + a.height, b.y, tolerance, stackOverlap)
    || edgeTouching(b.y + b.height, a.y, tolerance, stackOverlap)
  )) || (verticalOverlap > 8 && (
    edgeTouching(a.x + a.width, b.x, tolerance, stackOverlap)
    || edgeTouching(b.x + b.width, a.x, tolerance, stackOverlap)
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
    this.dockTolerance = stackOverlap > 0 ? Math.max(3, stackOverlap + 1) : 2;
    this.links = new Set();
    this.lastBounds = new Map();
    this.pendingWrites = new Map();
    this.suppressedUntil = new Map();
    this.activeMoves = new Map();
    this.mainGroupOffsets = null;
  }

  visibleBounds(id, window = this.windows[id], position = null) {
    const bounds = window.getBounds();
    return this.boundsFor(id, position ? { ...bounds, ...position } : bounds);
  }

  targets(exclude = [], visibleOnly = false) {
    const omitted = new Set(exclude);
    return Object.entries(this.windows).flatMap(([id, window]) => {
      if (omitted.has(id) || !window || window.isDestroyed()) return [];
      if (visibleOnly && typeof window.isVisible === 'function' && !window.isVisible()) return [];
      return [{ id, bounds: this.visibleBounds(id, window) }];
    });
  }

  attachExisting(id) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const bounds = this.visibleBounds(id, window);
    this.lastBounds.set(id, bounds);
    for (const target of this.targets([id])) {
      if (areDocked(bounds, target.bounds, this.dockTolerance, this.stackOverlap)) {
        this.links.add(linkKey(id, target.id));
      }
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
    this.pendingWrites.delete(id);
    this.suppressedUntil.delete(id);
    if (id === 'main') this.mainGroupOffsets = null;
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

  recordWrite(id, x, y) {
    const now = Date.now();
    const list = (this.pendingWrites.get(id) || []).filter((item) => now - item.time < 600);
    list.push({ x, y, time: now });
    if (list.length > 64) list.splice(0, list.length - 64);
    this.pendingWrites.set(id, list);
  }

  suppressNativeMoves(id, durationMs = 300) {
    this.suppressedUntil.set(id, Date.now() + durationMs);
  }

  isSuppressedNativeMove(id, current) {
    const now = Date.now();
    const until = this.suppressedUntil.get(id) || 0;
    if (now < until) return true;
    if (until) this.suppressedUntil.delete(id);
    const list = (this.pendingWrites.get(id) || []).filter((item) => now - item.time < 600);
    if (!list.length) {
      this.pendingWrites.delete(id);
      return false;
    }
    this.pendingWrites.set(id, list);
    // Fractional-DPI X11 ConfigureNotify echoes round DIP coordinates by +-1..2px
    // and can arrive behind newer drag frames.
    return list.some((item) => Math.abs(current.x - item.x) <= 2 && Math.abs(current.y - item.y) <= 2);
  }

  setNativePosition(id, x, y) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return false;
    if (typeof window.isFullScreen === 'function' && window.isFullScreen()) return false;
    const current = window.getBounds();
    const target = this.visibleBounds(id, window, { x, y });
    this.lastBounds.set(id, target);
    if (current.x === x && current.y === y) {
      return false;
    }
    this.recordWrite(id, x, y);
    // Reassert the size while moving. On fractional-DPI displays a plain
    // setPosition() makes Chromium grow the native window a little on every
    // move, which leaves an ever larger unpainted black band under the skin.
    window.setBounds({ x, y, width: target.width, height: target.height }, false);
    return true;
  }

  handleResize(id, previousHeight, nextHeight) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const deltaY = nextHeight - previousHeight;
    const parentOld = this.lastBounds.get(id) || { ...this.visibleBounds(id, window), height: previousHeight };
    if (deltaY !== 0) {
      const shifted = new Set([id]);
      const queue = [{ id, bottom: parentOld.y + previousHeight }];
      while (queue.length) {
        const current = queue.shift();
        for (const link of this.links) {
          const [a, b] = link.split('|');
          const other = a === current.id ? b : b === current.id ? a : null;
          if (!other || other === 'main' || shifted.has(other)) continue;
          const otherWindow = this.windows[other];
          if (!otherWindow || otherWindow.isDestroyed()) continue;
          const otherBounds = this.lastBounds.get(other) || this.visibleBounds(other, otherWindow);
          if (edgeTouching(current.bottom, otherBounds.y, this.dockTolerance + 2, this.stackOverlap)) {
            shifted.add(other);
            queue.push({ id: other, bottom: otherBounds.y + otherBounds.height });
            this.setNativePosition(other, otherBounds.x, otherBounds.y + deltaY);
          }
        }
      }
    }
    this.lastBounds.set(id, this.visibleBounds(id, window));
  }

  beginMove(id) {
    this.pendingWrites.delete(id);
    if (id !== 'main') {
      for (const link of [...this.links]) {
        if (link.split('|').includes(id)) this.links.delete(link);
      }
    }
    if (this.activeMoves.has(id)) return;
    this.activeMoves.set(id, null);
  }

  beginExplicitMove(id) {
    // Pointer-down must not break links: clicking a window to focus it should
    // leave a pinned group intact. Unlink only when the window actually moves.
    this.activeMoves.set(id, 'explicit');
    if (id === 'main') {
      const mainWindow = this.windows.main;
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const origin = this.lastBounds.get('main') || this.visibleBounds('main', mainWindow);
      const offsets = new Map();
      for (const follower of this.group('main')) {
        if (follower === 'main') continue;
        const followerWindow = this.windows[follower];
        if (!followerWindow || followerWindow.isDestroyed()) continue;
        const bounds = this.lastBounds.get(follower) || this.visibleBounds(follower, followerWindow);
        offsets.set(follower, { dx: bounds.x - origin.x, dy: bounds.y - origin.y });
      }
      this.mainGroupOffsets = offsets;
    }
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
      this.mainGroupOffsets = null;
      this.lastBounds.set('main', current);
      if (position) {
        const group = this.group('main');
        const externalTargets = this.targets([...group], true);
        let bestGroupSnap = null;
        for (const member of group) {
          const memberWindow = this.windows[member];
          if (!memberWindow || memberWindow.isDestroyed()) continue;
          if (typeof memberWindow.isVisible === 'function' && !memberWindow.isVisible()) continue;
          const memberBounds = member === 'main'
            ? current
            : (this.lastBounds.get(member) || this.visibleBounds(member, memberWindow));
          const candidate = snapBounds(memberBounds, externalTargets, this.threshold, this.stackOverlap);
          if (candidate && (!bestGroupSnap || candidate.score < bestGroupSnap.score)) {
            bestGroupSnap = {
              ...candidate,
              dx: candidate.bounds.x - memberBounds.x,
              dy: candidate.bounds.y - memberBounds.y,
            };
          }
        }
        if (bestGroupSnap) {
          for (const member of group) {
            const memberWindow = this.windows[member];
            if (!memberWindow || memberWindow.isDestroyed()) continue;
            const memberBounds = member === 'main'
              ? current
              : (this.lastBounds.get(member) || this.visibleBounds(member, memberWindow));
            this.setNativePosition(member, memberBounds.x + bestGroupSnap.dx, memberBounds.y + bestGroupSnap.dy);
          }
          for (const member of group) {
            const memberBounds = this.lastBounds.get(member);
            if (!memberBounds) continue;
            for (const target of externalTargets) {
              if (areDocked(memberBounds, target.bounds, this.dockTolerance, this.stackOverlap)) {
                this.links.add(linkKey(member, target.id));
              }
            }
          }
        }
      }
      return;
    }

    const targets = this.targets([id], true);
    const snapped = snapBounds(current, targets, this.threshold, this.stackOverlap);
    this.lastBounds.set(id, current);
    if (snapped) {
      this.setNativePosition(id, snapped.bounds.x, snapped.bounds.y);
      this.links.add(linkKey(id, snapped.target));
      for (const target of targets) {
        if (areDocked(snapped.bounds, target.bounds, this.dockTolerance, this.stackOverlap)) {
          this.links.add(linkKey(id, target.id));
        }
      }
    }
  }

  handleMove(id, position = null) {
    const window = this.windows[id];
    if (!window || window.isDestroyed()) return;
    const explicit = Boolean(position && this.activeMoves.get(id) === 'explicit');
    if (!position && this.activeMoves.get(id) === 'explicit') return;
    if (!explicit) {
      if (typeof window.isVisible === 'function' && !window.isVisible()) return;
      if (id !== 'main' && this.activeMoves.get('main') === 'explicit' && this.group('main').has(id)) return;
    }
    const current = this.visibleBounds(id, window, position);
    if (!explicit && this.isSuppressedNativeMove(id, current)) return;
    const previous = this.lastBounds.get(id);
    if (previous && previous.x === current.x && previous.y === current.y) return;

    if (explicit) {
      this.recordWrite(id, current.x, current.y);
      if (id !== 'main') this.beginMove(id);
    }

    if (id === 'main') {
      if (explicit && this.mainGroupOffsets) {
        this.lastBounds.set('main', current);
        for (const [follower, offset] of this.mainGroupOffsets) {
          this.setNativePosition(follower, current.x + offset.dx, current.y + offset.dy);
        }
        return;
      }
      const group = this.group('main');
      const deltaX = current.x - (previous?.x ?? current.x);
      const deltaY = current.y - (previous?.y ?? current.y);
      this.lastBounds.set('main', current);
      if (deltaX === 0 && deltaY === 0) return;
      for (const follower of group) {
        if (follower === 'main') continue;
        const followerWindow = this.windows[follower];
        if (!followerWindow || followerWindow.isDestroyed()) continue;
        const oldBounds = this.lastBounds.get(follower) || this.visibleBounds(follower, followerWindow);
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
