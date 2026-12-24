// The price inside a sentence stands out, wherever the language puts it.
export function Strong({ text, price }: { text: string; price: string }) {
  const at = text.lastIndexOf(price);
  return at < 0 ? <>{text}</> : <>{text.slice(0, at)}<b className="ofr-price">{price}</b>{text.slice(at + price.length)}</>;
}
