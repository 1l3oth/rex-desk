export const loopFindsNothing = (loop, taskSources = [], sourceIds = []) => Boolean(loop?.on) && !(taskSources || []).some(id => id === 'local' || sourceIds.includes(id));
