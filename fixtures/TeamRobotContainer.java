package frc.robot;

import edu.wpi.first.wpilibj2.command.button.CommandXboxController;

/**
 * Test fixture: the kind of RobotContainer a real team writes. Used to check that the
 * twin reads the team's own button map instead of imposing one.
 */
public class RobotContainer {
  public static final int kLeftLead = 1;
  public static final int kLeftFollow = 2;
  public static final int kRightLead = 3;
  public static final int kRightFollow = 4;
  public static final int kShooterTop = 14;
  public static final int kShooterBottom = 15;
  public static final int kIntakeRoller = 16;
  public static final int kClimbWinch = 20;

  private final CommandXboxController driver = new CommandXboxController(0);
  private final CommandXboxController operator = new CommandXboxController(1);

  private final Drivetrain drivetrain = new Drivetrain();
  private final Shooter shooter = new Shooter();
  private final Intake intake = new Intake();

  public RobotContainer() {
    configureBindings();
  }

  private void configureBindings() {
    drivetrain.setDefaultCommand(drivetrain.drive(
        () -> -driver.getLeftY(), () -> -driver.getLeftX()));

    driver.a().whileTrue(shooter.runFlywheel());
    driver.rightTrigger(0.4).whileTrue(shooter.feed());
    driver.leftBumper().toggleOnTrue(intake.runRollers());
    operator.y().onTrue(intake.deploy());
    driver.povRight().onTrue(shooter.hoodUp());
  }
}
