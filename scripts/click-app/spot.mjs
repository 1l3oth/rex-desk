// Where to press something. A link in a sentence can break over two lines, and the middle of the box around both can be empty;
// its first line always reaches the right end of that box, and a link on one line does too.
export const spot = (box, inText = false) => inText
  ? { x: box.x + box.w - Math.min(8, box.w / 2), y: box.y + Math.min(7, box.h / 2) }
  : { x: box.x + box.w / 2, y: box.y + box.h / 2 };
