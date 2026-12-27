// Safari cuts a Korean line right after an opening quote mark, whatever the style says: a button's name stays in one piece, with what hangs on it.
export const Quoted = ({ text }: { text: string }) => <>{text.split(/(“[^”]{1,30}”\S*)/).map((part, index) => index % 2 ? <span key={index} className="pd-said">{part}</span> : part)}</>;
