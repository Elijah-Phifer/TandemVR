/**
 * What the voice guide says on each VR tour step (demo only, as upstream's voice guide). Spoken in the same
 * friendly first person as upstream's `tour.*` lines (src/voice/lines.ts). Pre-record them with
 * `npm run voice:record:vr` (public/voice/vr/); until then they are spoken through the speech endpoint.
 */
import { TOUR_BUILD } from '../../tour/steps';

const B = TOUR_BUILD;
export const VR_TOUR_LINES: Record<string, string> = {
  welcome: "Hi, I'm your AI partner. Welcome to the robot cell in VR. I'll walk you through everything, and it only takes a few minutes. Press Next when you're ready.",
  look: "Take a look around. Your task is on the panel to your left, with a glowing frame around it. The block editor is on your right, and the robot is right in front of you.",
  'guide-on': "On a real cobot, you have to switch hand guiding on before you can move the arm by hand. Turn your palm toward you to bring up the pendant, and choose Position plus rotation under Hand guide. I've highlighted the button.",
  grab: "Now reach for the gripper at the end of the arm, where the arrow is pointing. When the ring glows, squeeze the grip button, or pinch your fingers, and move your hand. The robot follows you.",
  teach: "Keep holding the gripper, and press the trigger on your other hand, or the Teach button on the pendant. That saves the pose as a position you can use in your program.",
  blocks: `Great. Now let's build a program. In the block editor, drag Go home into your program, then drag Move to, and set it to ${B.approach.replace(/[._]/g, ' ')}. Follow the glowing block.`,
  run: "Press Run on the task panel. The cell resets, and the robot does exactly what your blocks say.",
  'grade-fail': "Now press Grade. The cell resets and your program is checked against the goals. It won't pass yet, because the program isn't finished, and that's okay.",
  fix: "Let's finish the program. Add Move to the grasp position, Close gripper, Move back up, and Go home. Or press Add them for me.",
  'grade-pass': "Press Grade once more. When every goal turns green, you've passed.",
  ask: "You can talk to me any time. Hold A or X and ask me a question out loud, then let go.",
  done: "That's everything. You're ready to program on your own. Press Finish to start your first task.",
};
