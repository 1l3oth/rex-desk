# What moves

The parts move by themselves. You need this page only for something that is no part.

| It means | Lively | Calm | Ready as |
|---|---|---|---|
| An agent works | a ring turns around its face | the same ring | `Face` |
| Something is being done | light runs over the words, a ring at the point | the point fades slowly | `Working` |
| Somebody writes | three dots | the same | `Typing` |
| An agent works, in a chat | seven pictures, each moves the way the work moves; a finished step glides to the right end, at the end all glide home | slower pictures, things fade | `WorkLine`, `WorkDone` |
| The same, on the right side | a small glass screen that shows the work | slower | `Scene` |
| A list comes | grey shapes fade in and out | the same | `Loading` |
| A block works | light travels along its edge | nothing | `Block busy` |
| A number changes | digits roll | the new one is there | `BigNumber` |
| Another one is picked | the drop of glass slides, 0.42 s | the mark jumps | `Choice` |
| Work goes on | a line that flows | nothing | `FlowLine` |

- **For show or for use?** For show (light, rolling, sliding): off in Calm. For use (works, loads): never off.
- **Cheap:** `transform` and `opacity` on a normal HTML box. **Dear, never without an end:** size, place, shadow, blur, colour, anything inside an SVG.
- Always at the full rate of the screen. When it is too heavy, move less, never more slowly drawn.
- Short things take 120 to 200 ms, something that slides 320 to 420 ms. Nothing bounces, nothing wiggles.
- `prefers-reduced-motion`: your own endless movement stops. `still()` says whether anything may move for show.
