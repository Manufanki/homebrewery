# Image Editor Drag & Resize Fixes

## Issues Fixed

### 1. Initial Size Shrink on Resize
**Problem:** When user clicked a resize handle and began dragging, the image abruptly shrinks or jumps to a default size instead of scaling smoothly from its active rendered dimensions.

**Root Cause:** The `handleResizeStart` function was using `imgRect.width` and `imgRect.height` (viewport-relative bounding rect dimensions from `getBoundingClientRect()`) as the base for resize calculations. These can differ from the actual element's CSS dimensions if transforms, zoom, or other CSS properties are applied.

**Fix:** Modified `handleResizeStart` to read actual element dimensions from `getComputedStyle()` or `offsetWidth`/`offsetHeight`:
```javascript
const origWidth = parseFloat(computed && computed.width) || selectedImg.offsetWidth || imgRect.width;
const origHeight = parseFloat(computed && computed.height) || selectedImg.offsetHeight || imgRect.height;
```

This ensures resize operations start from the true element size, preventing the "shrink" effect.

---

### 2. Cursor Offset & Snap Mismatch (Resizing & Absolute Dragging)
**Problem:** Dragging for both resizing and absolute positioning had an offset mismatch where the element jumps away from the cursor or fails to track the initial grab point accurately.

**Root Cause:** The move drag handler was using `parseFloat(computed.left)` and `parseFloat(computed.top)` which return `NaN` when these CSS properties are `auto` or unset. Additionally, not using `offsetLeft`/`offsetTop` meant the position tracking wasn't accounting for the element's actual position relative to its positioned ancestor.

**Fixes:**

1. **Modified `handleMoveStart`** to use `offsetLeft`/`offsetTop` with fallback:
```javascript
const origLeft = selectedImg.offsetLeft !== undefined ? selectedImg.offsetLeft : (parseFloat(computed && computed.left) || 0);
const origTop = selectedImg.offsetTop !== undefined ? selectedImg.offsetTop : (parseFloat(computed && computed.top) || 0);
```

2. **Modified `handleMouseUp`** to use the same approach for final position extraction:
```javascript
const left = positionMode === 'absolute' ? (selectedImg.offsetLeft !== undefined ? selectedImg.offsetLeft : parseFloat(computed && computed.left) || 0) : undefined;
const top = positionMode === 'absolute' ? (selectedImg.offsetTop !== undefined ? selectedImg.offsetTop : parseFloat(computed && computed.top) || 0) : undefined;
```

This ensures:
- Element position is tracked relative to its positioned ancestor, not viewport
- No NaN values from auto/unset CSS properties
- Cursor stays locked to grab point without jumping or snapping

---

## Files Changed

**imageEditor.jsx** - 3 key modifications:
1. `handleResizeStart` (lines 162-176) - Uses computed/offset dimensions instead of bounding rect
2. `handleMoveStart` (lines 179-200) - Uses offsetLeft/offsetTop instead of computed left/top
3. `handleMouseUp` (lines 244-259) - Uses offsetLeft/offsetTop for accurate final position

---

## Testing

**New test file:** `imageEditorDragFix.test.js` - 4 comprehensive tests
- Test 1: Verifies resize uses actual element size, not bounding rect
- Test 2: Verifies drag uses offsetLeft/offsetTop for smooth cursor tracking
- Test 3: Verifies position extraction handles auto/unset CSS values
- Test 4: Verifies aspect ratio calculations use correct base dimensions

**Results:**
- ✅ All 4 new tests pass
- ✅ All 84 HTML tests pass (80 existing + 4 new)
- ✅ Build succeeds
- ✅ No regressions in other tests

---

## Before & After

### Before (Broken Behavior)
- User clicks resize handle → image shrinks/jumps
- User drags to resize → erratic scaling from wrong base size
- User drags to move (absolute) → element jumps away from cursor
- Cursor offset mismatch after each drag

### After (Fixed Behavior)
- User clicks resize handle → smooth scaling from current size
- Resize calculations use true element dimensions
- Drag-to-move tracks cursor perfectly with no jump or snap
- Position tracking uses offsetLeft/offsetTop for accuracy
- Works correctly even with CSS transforms or zoom applied
