import { useCalm } from '../lib/calm';

// A number whose digits roll to the next one like the counter of a car. Every digit is a strip that slides behind its window.
const STRIP = '0123456789'.split('');
export function Rolling({ text, label }: { text: string; label?: string }) {
  const calm = useCalm();
  if (calm) return <span aria-label={label}>{text}</span>;
  // Counted from the right, so the last digit stays the last digit when the number grows.
  return (
    <span className="odo" role="img" aria-label={label || text}>
      {text.split('').map((sign, index) => {
        const key = text.length - index;
        if (/\D/.test(sign)) return <u key={`${key}${sign}`}>{sign}</u>;
        return <span key={key}><i style={{ transform: `translateY(${-Number(sign) * 10}%)` }}>{STRIP.map(one => <b key={one}>{one}</b>)}</i></span>;
      })}
    </span>
  );
}
