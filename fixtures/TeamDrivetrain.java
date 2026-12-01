package frc.robot.subsystems;

import com.ctre.phoenix6.hardware.TalonFX;
import com.revrobotics.spark.SparkMax;
import com.revrobotics.spark.config.SparkMaxConfig;

/** Test fixture: CAN ids come from Constants, the way most teams actually write them. */
public class Drivetrain {
  private final TalonFX leftLead = new TalonFX(RobotContainer.kLeftLead);
  private final TalonFX leftFollow = new TalonFX(RobotContainer.kLeftFollow);
  private final TalonFX rightLead = new TalonFX(RobotContainer.kRightLead);
  private final TalonFX rightFollow = new TalonFX(RobotContainer.kRightFollow);

  public Drivetrain() {
    leftFollow.setControl(new Follower(1, false));
    rightFollow.setControl(new Follower(3, false));
  }
}

class Shooter {
  private final SparkMax top = new SparkMax(RobotContainer.kShooterTop, MotorType.kBrushless);
  private final SparkMax bottom = new SparkMax(RobotContainer.kShooterBottom, MotorType.kBrushless);

  public Shooter() {
    SparkMaxConfig config = new SparkMaxConfig();
    config.smartCurrentLimit(40);
    config.statorCurrentLimit(40);
    top.configure(config, ResetMode.kResetSafeParameters, PersistMode.kPersistParameters);
  }
}

class Intake {
  private final SparkMax roller = new SparkMax(RobotContainer.kIntakeRoller, MotorType.kBrushed);
  private final VictorSPX climbWinch = new VictorSPX(RobotContainer.kClimbWinch);
}
