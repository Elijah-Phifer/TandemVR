/**
 * Scripted narration for the demo's voice guide (demo only — study sessions never speak).
 * Every line is pre-recorded to `public/voice/<id>.mp3` by `scripts/record-voice.ts` (OpenAI TTS).
 * After editing text here, re-run the script: it only re-records lines whose text changed.
 *
 * Ids: `tour.<stepId>` (tour steps), `task.<taskId>` (task intro), `passed.<taskId>` (task passed),
 * `fault.<FaultCode>` / `fault.generic`, `first.teach`, `first.run`.
 */
import type { FaultCode } from '../sim/types';

/** How the voice should sound (sent to the TTS model as instructions). */
export const VOICE_PERSONA =
  'A calm, light male AI companion from the near future, built into a friendly robot. ' +
  'Soft, airy and serene, with a smooth, gently synthetic polish: precise, evenly paced and softly articulated, like a kind ship computer. ' +
  'Unhurried, with small pauses between sentences. Reassuring and quietly encouraging; never loud, excited or salesy. ' +
  'Exclamation marks are gentle, not energetic.';

export const TOUR_LINES: Record<string, string> = {
  'tour.welcome': "Hi, I'm your AI partner. Let's take a quick look around before you program your first robot. It only takes a few minutes.",
  'tour.cell': "This is the robot cell, a live 3D simulation of the cobot and its workspace. Try dragging to spin the view, and scroll to zoom in.",
  'tour.goals': "Up here are your goals. When you press Grade, each one turns green or red to show how you did, and you can click them any time to read the full task.",
  'tour.pendant': "Over here is the teach pendant. Real cobot programmers use one just like it to move and program the robot.",
  'tour.open-jog': "Let's move the robot. Tap the Jog tile to open it.",
  'tour.stick': "Nice. Now drag the joystick and watch the arm move. The further you push, the faster it goes. Give it a try.",
  'tour.modes': "These buttons change what the joystick controls: the first three joints, the wrist joints, straight lines, or turning the tool.",
  'tour.teach': "When the gripper is where you want it, press Teach position. The robot remembers that spot so your program can go back to it.",
  'tour.guide': "You can also turn on Hand guide and drag the green handle on the gripper, just like pulling a real cobot by hand.",
  'tour.open-program': "Now let's look at the program. Tap Program at the bottom of the pendant.",
  'tour.editor.blocks': "This is where you build your program. It runs from top to bottom, starting at the blue When Run is pressed block. Let's build one together that picks up the part.",
  'tour.editor.code': "This is where you write your program in JavaScript. Each line is one robot command, and they run in order. Let's write one together that picks up the part.",
  'tour.build-home.blocks': "Step one. Open Motion in the toolbox, and drag Go home under When Run is pressed, until it clicks into place.",
  'tour.build-home.code': "Step one. On the first line, type await robot dot home. That way, every run starts from the same spot.",
  'tour.build-approach.blocks': "Step two. Drag a Move to block under Go home, and pick the approach position above the part in its menu. Joint move is fine here.",
  'tour.build-approach.code': "Step two. Add a joint move to the approach position above the part, with robot dot move J.",
  'tour.build-grab.blocks': "Step three. Add the straight line Move to block, and choose the position right at the part. Then add Close gripper, from the Gripper category, to grab it.",
  'tour.build-grab.code': "Step three. Move straight down onto the part with robot dot move L, then close the gripper to grab it.",
  'tour.build-lift.blocks': "Last step. Lift straight back up to the approach position, with another straight line move, and finish with Go home.",
  'tour.build-lift.code': "Last step. Move straight back up to the approach position, and finish with robot dot home.",
  'tour.grade-early': "Your program grabs the part, but it doesn't lift it or go home yet. Press Grade to see what happens when a task isn't finished. Grade puts the part back and runs your program from the top.",
  'tour.grade-card': "Not passed yet, and that's completely fine. Green goals are met, red ones are not. The robot grabbed the part but never lifted it. You can grade as often as you like.",
  'tour.run': "Before grading again, test your finished program. Press Run and watch. Does the robot lift the part and bring it home? Step runs one command at a time, and the red Stop button halts the robot right away.",
  'tour.grade-pass': "Did it work? If not, fix your program and run it again. When you're confident it works, press Grade.",
  'tour.passed': "Passed! Every goal is green. That's how every task works. Run to test as often as you like, then Grade when you're confident.",
  'tour.ai': "And this is me! Ask me anything. I can test ideas in a hidden copy of the cell, draw blocks, play example clips, and suggest changes. Nothing changes until you say yes.",
  'tour.reset': "Here you can change the simulation speed. Reset puts every part back where it started, and keeps your program and positions.",
  'tour.done': "That's the tour! Everything you did was just practice, so your task starts fresh. Have fun, and remember, I'm right here whenever you get stuck.",
};

export const TASK_LINES: Record<string, string> = {
  'task.tut-jog-teach': "Here's your first task. A part is waiting at the end of the conveyor. Open Jog, move the gripper just above the part, and press Teach position. Make sure it's called P1.",
  'task.tut-first-program': "Time for your first program. Make the robot go home, move above the fixture plate, then above the bin, and back home. Then press Run and watch it go.",
  'task.factory-pick-one': "A part is coming down the conveyor. Wait until the sensor sees it, then pick it up and place it on the fixture plate. Tip: come straight down from the approach position.",
  'task.factory-bin-three': "Three parts are on the way, and they all go in the reject bin. The loop is half written. Finish it: grab the part, lift it straight up, move over the bin, and let go.",
  'task.sort-colors': "Six parts arrive in a random color order. Check the color sensor when a part is waiting, and drop each one in the bin with the matching color.",
  'task.palletize-2x2x2': "This palletizer should stack eight cubes, two by two, two layers high, but the stack comes out wrong. There are three bugs. Run it first and watch closely.",
  'task.kitchen-pour': "This robot should pour the pitcher until the cup is at least eighty percent full, then set it down upright. There are two bugs. Run it and see what goes wrong.",
  'task.lab-tubes': "Let's move to the lab. Move all three test tubes from the tray into the rack, keeping them fifty millimeters apart, just like on the tray.",
  'task.duo-tutorial': "Now there are two arms, each with its own program. The left arm carries the block to the middle, and the right arm takes it from there. Use Wait for each other so they don't bump.",
  'task.duo-handover': "Only the left arm reaches the infeed, and only the right arm reaches the outfeed. Pass the green bar between them in mid-air, and take turns with Wait for each other.",
  'task.duo-throughput': "Both arms share one conveyor. The left arm takes the red parts and the right arm takes the blue ones. Keep them out of each other's way at the pick spot.",
  'task.duo-assembly': "Final challenge! Build the stack: spacer, then gear, then the propeller on top. The propeller is too wide for one gripper, so grab it with both arms and Move together.",
};

export const PASSED_LINES: Record<string, string> = {
  'passed.tut-jog-teach': "Nice work, you taught your first position! Next, let's turn positions into a program.",
  'passed.tut-first-program': "Your first program works! Up next, picking a real part off the conveyor.",
  'passed.factory-pick-one': "Great pick! Next, you'll finish a loop that handles three parts in a row.",
  'passed.factory-bin-three': "All three parts are in the bin. Nicely done! Next up, sorting parts by color.",
  'passed.sort-colors': "Every part is in the right bin. Great job! Next, let's fix a broken palletizer.",
  'passed.palletize-2x2x2': "Perfect stack! You found all three bugs. Next, a pouring robot needs your help.",
  'passed.kitchen-pour': "The cup is full and the pitcher's upright. Well done! Next, on to the lab.",
  'passed.lab-tubes': "All tubes are racked. Nice and precise! Next, you'll program two arms at once.",
  'passed.duo-tutorial': "Your two arms worked together perfectly! Next, try a mid-air handover.",
  'passed.duo-handover': "Smooth handover! Next, both arms share a busy conveyor.",
  'passed.duo-throughput': "Both arms kept up with the conveyor. Great teamwork! One last challenge: the assembly.",
  'passed.duo-assembly': "You built the whole assembly. Amazing work! You've finished every task. Feel free to go back and try them with code, or a different robot.",
};

export const FAULT_LINES: Record<FaultCode | 'generic', string> = {
  UNREACHABLE: "Oops, the robot can't reach that spot. It's either too far away, or the tool can't point that way there. Try re-teaching the position a little closer.",
  JOINT_LIMIT: "That move would push one of the joints past its limit. Try a different path, or re-teach the position with the arm in a more relaxed pose.",
  SINGULARITY: "The arm hit an awkward pose on that straight-line move. Try a joint move instead, or add a stop along a different path.",
  COLLISION: "The robot stopped because it would have hit something. Add a position above the object, so it comes in from the top.",
  INVALID_ARG: "One of the blocks has a value the robot doesn't understand, like a position name that doesn't exist yet. Check the highlighted block.",
  TIMEOUT: "The robot waited too long for something that never happened. Check that the signal or sensor you're waiting for actually turns on.",
  RUNAWAY: "The program kept going without the robot doing anything, maybe a loop that never ends. Check your loops and waits.",
  USER_ERROR: "There's a mistake in the program itself. Check the log on the pendant to see which line stopped it.",
  SIM_TIME_LIMIT: "The program ran out of time. Look for waits that last too long, or a loop that runs more often than it needs to.",
  ARM_COLLISION: "The two arms would have bumped into each other. Use Wait for each other, so one arm moves out of the way first.",
  SHARED_GRASP: "Both arms are holding the same part, so one arm can't move it alone. Have one arm let go first, or use Move together.",
  NEEDS_TWO_HANDS: "That part is too big for one gripper. Grab it with both arms, then carry it with Move together.",
  SYNC_MISMATCH: "The two arms' programs don't line up. Each Wait for each other or Move together needs a partner in the other arm's program.",
  generic: "The robot stopped with a problem. Check the message in the cell, or ask me and I'll help you figure it out.",
};

export const FIRST_LINES: Record<string, string> = {
  'first.teach': "Got it, position saved! You can see it in the Positions screen, and use it in your program.",
  'first.run': "Here we go! Watch the 3D cell. The block that's running lights up as the robot moves.",
};

export const VOICE_LINES: Record<string, string> = {
  ...TOUR_LINES, ...TASK_LINES, ...PASSED_LINES,
  ...Object.fromEntries(Object.entries(FAULT_LINES).map(([k, v]) => [`fault.${k}`, v])),
  ...FIRST_LINES,
};

/** The line for a tour step (the program-building steps have a blocks and a code version). */
const PER_EDITOR = new Set(['editor', 'build-home', 'build-approach', 'build-grab', 'build-lift']);
export function tourLineId(stepId: string, editor: 'blocks' | 'code'): string {
  return PER_EDITOR.has(stepId) ? `tour.${stepId}.${editor}` : `tour.${stepId}`;
}
