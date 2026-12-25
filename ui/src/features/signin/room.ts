import { createContext, useContext } from 'react';

// What a screen may ask of the room it stands in; <Room> in frame.tsx answers.
export type Open = readonly [angle: number, light: number];
export interface Inside {
  screen: (open: Open, letter: string) => void;
  typed: (digits: number) => void; // each digit of a code makes the person's own square brighter
  walkIn: () => void; // the answer is yes: call it just before going to the desk, which is a new page
}
export const RoomContext = createContext<Inside>({ screen: () => {}, typed: () => {}, walkIn: () => {} });
export const useRoom = () => useContext(RoomContext);
