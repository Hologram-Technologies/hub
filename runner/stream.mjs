// The kernel's release rule (app/src/Stream.lex.tex), as the runner carries it
// out. Lean proves the rule for every input (StreamFinal, StreamResume); HK-59
// pins these lines to it, so the runner cannot send what the rule holds back.
//
// A streamed file's final piece is sent only when the whole file was accepted,
// and a request to resume is answered from where it left off only when no byte
// of the file was ever sent before the file was checked.
export const SEND = 40, CUT = 41, RESUME = 42, WHOLE = 43;
export const releaseDecision = (final, accepted) => (final === 1 ? (accepted === 1 ? SEND : CUT) : SEND);
export const resumeDecision = (sentEarly) => (sentEarly === 0 ? RESUME : WHOLE);
