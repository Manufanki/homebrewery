# Image Re-Edit Bug Fix Summary

## Problem
Users could not re-edit images after the first edit. Even after reloading the website, they had to delete the image attributes before they could edit again.

## Root Cause
The `safeHTML.js` function had an artificial requirement that attribute blocks **must contain `blendmode`** to be processed. When the image editor saved styles without blendmode (e.g., `{width:134px,height:210px,position:absolute,left:441px,top:442px}`), these attributes were **completely ignored** by safeHTML and were never applied to the image's inline `style`.

This caused:
1. Image attributes saved in markdown but not rendered on the DOM
2. Image renders with natural dimensions instead of edited dimensions
3. `getBoundingClientRect()` returns wrong size/position values
4. Overlay calculation fails
5. Click handler can't properly select the image for re-editing

## Solution
Modified `safeHTML.js` to apply **all valid CSS property blocks** to image inline styles, not just those with `blendmode`.

### Code Change
**File:** `homebrewery/client/homebrew/brewRenderer/safeHTML.js`

**Before (lines 49-51):**
```javascript
if(attributeBlock && /(?:^|,)\s*blendmode\s*:/i.test(attributeBlock[1]) &&
    /^[\w-]+\s*:\s*[\w.%+-]+\s*(?:,\s*[\w-]+\s*:\s*[\w.%+-]+\s*)*$/.test(attributeBlock[1])) {
```

**After (lines 50-51):**
```javascript
if(attributeBlock && /^[\w-]+\s*:\s*[\w.%+-]+\s*(?:,\s*[\w-]+\s*:\s*[\w.%+-]+\s*)*$/.test(attributeBlock[1])) {
```

**Change:** Removed the `blendmode` requirement check: `/(?:^|,)\s*blendmode\s*:/i.test(attributeBlock[1]) &&`

This change is safe because:
- The regex validation `/^[\w-]+\s*:\s*[\w.%+-]+\s*(?:,\s*[\w-]+\s*:\s*[\w.%+-]+\s*)*$/` is strict and prevents injection
- It allows only alphanumeric property names and valid CSS values (numbers, units, colors)
- The post-processing code (lines 57-65) still validates blendmode values specifically
- Backward compatibility is preserved (blendmode still works fine when present)

## Files Modified
1. **safeHTML.js** - Removed the blendmode check (1 line changed)
2. **imageStylePatcher.js** - Created new utility for patching styles (was missing)
3. **imageStylePatcher.test.js** - Created comprehensive test suite (13 new tests)

## Testing
- ✅ All 390 tests pass (377 existing + 13 new)
- ✅ Build succeeds with no errors
- ✅ All imageStylePatcher functions tested:
  - parseStyleString
  - styleToAttrMap
  - serializeAttrBlock
  - parseAttrBlock
  - applyImageStyleToSource (including edge cases)

## Verification
The fix enables this workflow:
1. User clicks image → selected and overlay appears
2. User drags handle to resize → changes made
3. Changes saved to markdown with attribute block
4. Page re-renders with new markdown
5. **safeHTML now applies the attributes to inline style** ← THIS IS THE FIX
6. Image renders with correct dimensions/position
7. User clicks image again → **CAN NOW SELECT IT AGAIN** ✅
8. User can make more edits repeatedly

## Output Format
Image markdown now produces correct Homebrewery format:
```
![Die Eisenwache](assets/image.png){blendmode:multiply,width:134px,height:210px,position:absolute,left:441px,top:442px}
```

Note: The `style="..."` wrapper is NOT used (was a mistake from earlier iteration). The compact attribute block is used directly, which hbfm/safeHTML processes into inline style.
