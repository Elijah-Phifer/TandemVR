// The program the guided tour builds step by step.
await robot.home();
await robot.moveJ('pick.approach');
await robot.moveL('pick');
await gripper.close();
await robot.moveL('pick.approach');
await robot.home();
