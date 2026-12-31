// The file a person or an agent wants to look at; scripts/design/look.mjs puts it in here.
declare module 'virtual:look-file' {
  const One: import('react').ComponentType | undefined;
  export default One;
  export const place: string | undefined, examples: Record<string, import('react').ReactNode> | undefined;
}
