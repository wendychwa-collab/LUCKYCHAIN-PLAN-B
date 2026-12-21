"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { BallCollider, CuboidCollider, Physics, RigidBody, type RapierRigidBody } from "@react-three/rapier";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

type ElementName = "木" | "火" | "土" | "金" | "水";
type BallData = {
  number: number;
  position: [number, number, number];
  color: string;
  stemBranch: string;
  animal: string;
  element: ElementName;
};

const stems = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const branches = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const animals = ["鼠", "牛", "虎", "兔", "龍", "蛇", "馬", "羊", "猴", "雞", "狗", "豬"];
const elementByStem: ElementName[] = ["木", "木", "火", "火", "土", "土", "金", "金", "水", "水"];
const colors: Record<ElementName, string> = {
  木: "#69b887", 火: "#e47761", 土: "#d2a65e", 金: "#e0cc8a", 水: "#78a9dc",
};
const INTAKE_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(4.45, 2.08, 0.08),
  new THREE.Vector3(3.75, 2.62, 0.12),
  new THREE.Vector3(2.35, 2.82, 0.1),
  new THREE.Vector3(0.85, 2.82, 0.06),
  new THREE.Vector3(-0.55, 2.68, 0.02),
  new THREE.Vector3(-1.75, 2.42, 0),
  new THREE.Vector3(-2.65, 2.13, 0),
  new THREE.Vector3(-2.65, 1.62, 0),
]);
const OUTLET_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-2.65, -1.68, 0),
  new THREE.Vector3(-2.65, -2.12, 0),
  new THREE.Vector3(-2.35, -2.52, 0),
  new THREE.Vector3(-1.15, -2.82, 0),
  new THREE.Vector3(0.25, -2.88, 0),
  new THREE.Vector3(1.75, -2.96, 0),
  new THREE.Vector3(4.25, -3.04, 0),
]);
const PREVIEW_DRAW = [7, 14, 21, 28, 35, 42, 49];

// Six main numbers are drawn at a measured pace; the special number waits
// another 30 seconds after the sixth ball has settled on the display rack.
function drawDelaySeconds(drawIndex: number) {
  if (drawIndex < 0) return Number.POSITIVE_INFINITY;
  // All 49 balls enter in about six seconds; allow a short mixing interval,
  // then reveal six main numbers at six-second intervals and the special
  // number thirty seconds after the sixth main number.
  if (drawIndex < 6) return 9 + drawIndex * 6;
  return 9 + 5 * 6 + 30;
}


function getLiChunUtc(year: number) {
  return Date.UTC(1900, 0, 6, 2, 5) + 31556925974.7 * (year - 1900) + 42467 * 60000;
}

function getGanzhiYearIndex(date: Date) {
  const year = date.getUTCFullYear();
  const effectiveYear = date.getTime() < getLiChunUtc(year) ? year - 1 : year;
  return ((effectiveYear - 1984) % 60 + 60) % 60;
}

function makeBalls(date: Date): BallData[] {
  const yearIndex = getGanzhiYearIndex(date);
  return Array.from({ length: 49 }, (_, index) => {
    const number = index + 1;
    const ganzhiIndex = (yearIndex + number - 1) % 60;
    const stemIndex = ganzhiIndex % 10;
    const branchIndex = ganzhiIndex % 12;
    const element = elementByStem[stemIndex];
    const column = index % 7;
    const row = Math.floor(index / 7);
    // 49 顆球依 01–49 順序排成 7×7 球架；待機時完全靜止。
    return {
      number,
      position: [1.35 + column * 0.53, 1.72 - row * 0.53, 0] as [number, number, number],
      color: colors[element],
      stemBranch: stems[stemIndex] + branches[branchIndex],
      animal: animals[branchIndex],
      element,
    };
  });
}

function createSlotTexture(index: number, number: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, 256, 128);
    context.fillStyle = "#f0dfb8";
    context.font = "bold 34px 'Noto Sans TC', sans-serif";
    context.textAlign = "center";
    context.fillText(index === 6 ? "特碼" : `平碼 ${index + 1}`, 128, 42);
    context.fillStyle = "#fff8e8";
    context.font = "bold 54px Georgia, serif";
    context.fillText(String(number).padStart(2, "0"), 128, 104);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createBallNumberTexture(ball: BallData) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, 256, 256);
    context.beginPath();
    context.arc(128, 128, 120, 0, Math.PI * 2);
    context.fillStyle = "#f4e8c6";
    context.fill();
    context.lineWidth = 9;
    context.strokeStyle = "#6e5630";
    context.stroke();
    context.fillStyle = "#172019";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "bold 112px Georgia, serif";
    context.fillText(String(ball.number).padStart(2, "0"), 128, 132);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createBallTexture(ball: BallData) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, 512, 512);
    const gradient = context.createRadialGradient(170, 125, 20, 256, 256, 250);
    gradient.addColorStop(0, "#fffdf2");
    gradient.addColorStop(0.42, ball.color);
    gradient.addColorStop(1, "#171b16");
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(256, 256, 244, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f4e8c6";
    context.lineWidth = 13;
    context.stroke();
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#182019";
    context.font = "bold 174px Georgia, serif";
    context.fillText(String(ball.number).padStart(2, "0"), 256, 222);
    context.font = "bold 62px 'Noto Sans TC', sans-serif";
    context.fillText(ball.stemBranch + " · " + ball.animal, 256, 340);
    context.font = "bold 48px 'Noto Sans TC', sans-serif";
    context.fillText("五行 " + ball.element, 256, 405);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function LotteryBall({ ball, active, pulse, drawIndex, onReveal }: {
  ball: BallData;
  active: boolean;
  pulse: number;
  drawIndex: number;
  onReveal: (number: number, drawIndex: number) => void;
}) {
  const body = useRef<RapierRigidBody>(null);
  const texture = useMemo(() => createBallTexture(ball), [ball]);
  const numberTexture = useMemo(() => createBallNumberTexture(ball), [ball]);
  const visual = useRef<THREE.Mesh>(null);
  const numberLabel = useRef<THREE.Group>(null);
  const visualWorldQuaternion = useRef(new THREE.Quaternion());
  const displayStartedAt = useRef<number | null>(null);
  const travelStartedAt = useRef<number | null>(null);
  const roundStartedAt = useRef<number | null>(null);
  const entered = useRef(false);
  const exitStarted = useRef(false);
  const exited = useRef(false);

  useEffect(() => {
    travelStartedAt.current = null;
    roundStartedAt.current = null;
    entered.current = false;
    exitStarted.current = false;
    exited.current = false;
    displayStartedAt.current = null;
    visual.current?.scale.setScalar(1);
    if (body.current) {
      body.current.setTranslation({ x: ball.position[0], y: ball.position[1], z: ball.position[2] }, true);
      body.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.current.setAngvel({ x: 0, y: 0, z: 0 }, true);
      // Balls are held on the loading rack until their scripted tube transit ends.
      body.current.setGravityScale(0, true);
    }
  }, [active, pulse, ball.position]);

  useFrame((state, delta) => {
    if (numberLabel.current && visual.current) {
      visual.current.getWorldQuaternion(visualWorldQuaternion.current);
      numberLabel.current.quaternion.copy(visualWorldQuaternion.current.invert().multiply(state.camera.quaternion));
    }
    if (!active || !body.current) return;
    const n = ball.number;
    const now = state.clock.elapsedTime;
    if (roundStartedAt.current === null) roundStartedAt.current = now;
    if (!entered.current) {
      if (travelStartedAt.current === null) travelStartedAt.current = now + (n - 1) * 0.95;
      const elapsed = now - travelStartedAt.current;
      if (elapsed < 0) return;
      const approach = THREE.MathUtils.clamp(elapsed / 0.18, 0, 1);
      const tubeProgress = THREE.MathUtils.clamp((elapsed - 0.18) / 0.52, 0, 1);
      const approachEase = approach * approach * (3 - 2 * approach);
      const tubeEase = tubeProgress * tubeProgress * (3 - 2 * tubeProgress);
      const start = new THREE.Vector3(...ball.position);
      const intakeStart = INTAKE_CURVE.getPointAt(0);
      const position = start.lerp(intakeStart, approachEase);
      if (elapsed > 0.18) position.copy(INTAKE_CURVE.getPointAt(tubeEase));
      body.current.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
      body.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
      if (tubeProgress >= 1) {
        entered.current = true;
        const target = INTAKE_CURVE.getPointAt(1);
        body.current.setTranslation({ x: target.x, y: target.y, z: target.z }, true);
        // From this point onward Rapier owns the ball: real gravity and collisions apply.
        body.current.setGravityScale(1, true);
      }
      return;
    }

    if (exited.current) return;

    // The same physical ball travels down the outlet and is placed onto its numbered rack slot.
    if (drawIndex >= 0 && roundStartedAt.current !== null) {
      const drawDelay = drawDelaySeconds(drawIndex);
      const roundElapsed = now - roundStartedAt.current;
      if (roundElapsed >= drawDelay && !exitStarted.current) {
        exitStarted.current = true;
        // Pause free-flight gravity while the same ball is guided through the outlet track.
        body.current.setGravityScale(0, true);
      }
      if (exitStarted.current) {
        const progress = THREE.MathUtils.clamp((roundElapsed - drawDelay) / 2.1, 0, 1);
        const eased = progress * progress * (3 - 2 * progress);
        const point = OUTLET_CURVE.getPointAt(eased);
        const finalX = -0.5 + drawIndex * 0.65;
        body.current.setTranslation({
          x: THREE.MathUtils.lerp(point.x, finalX, eased),
          y: THREE.MathUtils.lerp(point.y + 0.18, -2.65, eased),
          z: 0,
        }, true);
        body.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.current.setAngvel({ x: 0, y: 0, z: 0 }, true);

        if (progress >= 1) {
          if (displayStartedAt.current === null) displayStartedAt.current = now;
          const holdElapsed = now - displayStartedAt.current;
          // A restrained reveal pulse; no oversized floating ball or airborne pause.
          visual.current?.scale.setScalar(holdElapsed < 0.16 ? 1.12 : 1);
          if (holdElapsed >= 0.16) {
            body.current.setTranslation({ x: finalX, y: -2.65, z: 0 }, true);
            body.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
            body.current.setAngvel({ x: 0, y: 0, z: 0 }, true);
            body.current.sleep();
            exited.current = true;
            onReveal(n, drawIndex);
          }
        }
        return;
      }
    }

    // 進入球倉後才由重力、低反彈碰撞與緩慢攪動接手。
    const phase = now + n * 0.7;
    body.current.applyImpulse({
      x: Math.sin(phase * 1.1) * delta * 0.065,
      y: Math.sin(phase * 1.7) * delta * 0.045,
      z: Math.cos(phase * 1.1) * delta * 0.065,
    }, true);
    body.current.applyTorqueImpulse({
      x: Math.sin(phase) * delta * 0.11,
      y: delta * 0.075,
      z: Math.cos(phase) * delta * 0.11,
    }, true);
  });

  return (
    <RigidBody
      ref={body}
      colliders="ball"
      position={ball.position}
      restitution={0.12}
      friction={0.68}
      linearDamping={0.42}
      angularDamping={0.52}
    >
      <mesh ref={visual} castShadow receiveShadow>
        <sphereGeometry args={[0.22, 36, 36]} />
        <meshStandardMaterial map={texture} roughness={0.2} metalness={0.12} />
        {/* A camera-facing number badge keeps the drawn number readable throughout the animation. */}
        <group ref={numberLabel}>
          <mesh position={[0, 0, 0.224]}>
            <planeGeometry args={[0.31, 0.31]} />
            <meshBasicMaterial map={numberTexture} transparent depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-2} side={THREE.DoubleSide} />
          </mesh>
        </group>
      </mesh>
    </RigidBody>
  );
}

function MachineScene({ active, pulse, date, elapsed, onReveal }: {
  active: boolean;
  pulse: number;
  date: Date;
  elapsed: number;
  onReveal: (number: number, drawIndex: number) => void;
}) {
  const balls = useMemo(() => makeBalls(date), [date]);
  const cageBody = useRef<RapierRigidBody>(null);
  const cageVisual = useRef<THREE.Group>(null);
  const intakeGeometry = useMemo(() => new THREE.TubeGeometry(INTAKE_CURVE, 160, 0.30, 20, false), []);
  const outletGeometry = useMemo(() => new THREE.TubeGeometry(OUTLET_CURVE, 120, 0.29, 16, false), []);
  const slotTextures = useMemo(() => PREVIEW_DRAW.map((number, index) => createSlotTexture(index, number)), []);
  const outletGateOpen = active && PREVIEW_DRAW.some((_, index) => elapsed >= drawDelaySeconds(index) && elapsed < drawDelaySeconds(index) + 2.2);
  const shellPoints = useMemo(() => Array.from({ length: 1800 }, (_, index) => {
    const y = 1 - 2 * (index + 0.5) / 1800;
    const radius = Math.sqrt(1 - y * y);
    const angle = Math.PI * (3 - Math.sqrt(5)) * index;
    const x = 2.17 * radius * Math.cos(angle);
    const z = 2.17 * radius * Math.sin(angle);
    // 球倉側壁保持完整封閉；所有球只經透明頂部吸球管進入。
    // 頂部吸球入口，以及僅容單球通過的底部窄頸出口。
    if (y > 0.88 && x * x + z * z < 0.78) return null;
    if (y < -0.96 && x * x + z * z < 0.20) return null;
    return [x, 2.17 * y, z] as [number, number, number];
  }).filter((point): point is [number, number, number] => point !== null), []);

  useFrame((state) => {
    // Roughly one slow revolution every 5.7 seconds, not a violent spin.
    const rotation = active ? state.clock.elapsedTime * 1.1 : 0;
    const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      active ? Math.sin(state.clock.elapsedTime * 2.1) * 0.16 : 0,
      rotation,
      active ? Math.sin(state.clock.elapsedTime * 1.7) * 0.12 : 0,
    ));
    cageVisual.current?.quaternion.copy(quaternion);
    cageBody.current?.setNextKinematicRotation(quaternion);
  });

  return (
    <>
      <ambientLight intensity={1.2} />
      <directionalLight position={[3, 7, 8]} intensity={2.5} castShadow />
      <pointLight position={[-5, 2, 3]} color="#8dc8a6" intensity={30} distance={10} />
      <pointLight position={[-1, -3, -4]} color="#d8b66f" intensity={22} distance={9} />

      {/* 透明吸球管：從球架上方延伸至球倉頂部的獨立入口 */ }
      <mesh geometry={intakeGeometry}>
        <meshPhysicalMaterial color="#c7eee2" transmission={0.94} thickness={0.16} roughness={0.06} metalness={0.04} transparent opacity={0.34} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={INTAKE_CURVE.getPointAt(0).toArray()}>
        <torusGeometry args={[0.30, 0.035, 16, 48]} />
        <meshStandardMaterial color="#d9c38f" metalness={0.86} roughness={0.18} />
      </mesh>
      {/* 球倉頂部玻璃罩與入口頸圈 */ }
      <mesh position={[-2.65, 2.14, 0]}>
        <sphereGeometry args={[0.34, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
        <meshPhysicalMaterial color="#d9f3e8" transmission={0.9} thickness={0.12} roughness={0.04} transparent opacity={0.3} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[-2.65, 2.12, 0]}>
        <torusGeometry args={[0.34, 0.045, 16, 48]} />
        <meshStandardMaterial color="#d9bd83" metalness={0.88} roughness={0.18} />
      </mesh>

      <group position={[-2.65, 0, 0]}>
        <group ref={cageVisual}>
          <mesh>
            <sphereGeometry args={[2.48, 56, 40]} />
            <meshPhysicalMaterial color="#b9dfce" transparent opacity={0.09} roughness={0.06} metalness={0.12} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          <mesh>
            <sphereGeometry args={[2.5, 40, 28]} />
            <meshBasicMaterial color="#d9c38f" wireframe transparent opacity={0.14} />
          </mesh>
          {[0, Math.PI / 3, -Math.PI / 3].map((rotation, index) => (
            <mesh key={index} rotation={[0, 0, rotation]}>
              <torusGeometry args={[2.51, 0.026, 12, 112]} />
              <meshStandardMaterial color="#d9bd83" metalness={0.86} roughness={0.2} />
            </mesh>
          ))}
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[2.51, 0.02, 10, 112]} />
            <meshStandardMaterial color="#b99b62" metalness={0.84} roughness={0.22} />
          </mesh>
        </group>
        <mesh position={[0, -2.82, 0]} castShadow>
          <cylinderGeometry args={[1.45, 1.72, 0.34, 64]} />
          <meshStandardMaterial color="#34382f" metalness={0.86} roughness={0.28} />
        </mesh>
        <mesh position={[0, -3.02, 0]}>
          <cylinderGeometry args={[1.72, 1.78, 0.12, 64]} />
          <meshStandardMaterial color="#b99a61" metalness={0.88} roughness={0.2} />
        </mesh>
      </group>

      <Physics gravity={[0, -9.81, 0]} timeStep={1 / 60} interpolate>
        {/* The pre-intake 7×7 ball rack is a solid backplate. Balls are held
            by zero gravity until their individual intake animation begins. */}
        <RigidBody type="fixed" colliders={false} position={[2.94, 0.13, -0.31]}>
          <CuboidCollider args={[2.12, 1.9, 0.08]} friction={0.9} restitution={0.02} />
        </RigidBody>
        <RigidBody ref={cageBody} type="kinematicPosition" colliders={false} position={[-2.65, 0, 0]}>
          {/* 常閉式單球閘門：攪球時封住出口，只有預定出球球體會沿展示動畫通過窄頸。 */}
          <BallCollider args={[0.30]} position={[0, -2.12, 0]} friction={0.9} restitution={0.02} />
          {/* Sealed inner floor: prevents balls escaping through the bottom of the drum. */}
          <CuboidCollider args={[1.9, 0.12, 1.9]} position={[0, -2.34, 0]} friction={0.9} restitution={0.02} />
          {shellPoints.map((position, index) => (
            <BallCollider key={index} args={[0.29]} position={position} friction={0.72} restitution={0.08} />
          ))}
        </RigidBody>
        <RigidBody type="fixed" colliders={false} position={[1.45, -2.94, 0]}>
          {/* Solid rack floor and raised side rails: displayed balls cannot fall through an opening. */}
          <CuboidCollider args={[2.775, 0.07, 0.51]} />
          <CuboidCollider args={[2.775, 0.11, 0.028]} position={[0, 0.12, -0.47]} />
          <CuboidCollider args={[2.775, 0.11, 0.028]} position={[0, 0.12, 0.47]} />
        </RigidBody>
                {balls.map((ball) => <LotteryBall key={ball.number} ball={ball} active={active} pulse={pulse} drawIndex={PREVIEW_DRAW.indexOf(ball.number)} onReveal={onReveal} />)}
        {/* 球倉底部不設敞開式大洞；底部出口由外觀閘門與逐顆出球動畫控制。 */}
      </Physics>

      {/* 單球出口：窄頸口、常閉閘門與透明承接坡道 */ }
      <mesh position={[-2.65, -2.17, 0]} visible={!outletGateOpen}>
        <cylinderGeometry args={[0.30, 0.30, 0.12, 48]} />
        <meshStandardMaterial color="#b99a61" metalness={0.88} roughness={0.2} />
      </mesh>
      <mesh position={[-2.65, -2.235, 0]}>
        <torusGeometry args={[0.27, 0.035, 16, 48]} />
        <meshStandardMaterial color="#e2c98e" metalness={0.9} roughness={0.16} />
      </mesh>
      <mesh geometry={outletGeometry}>
        <meshPhysicalMaterial color="#c7eee2" transmission={0.9} thickness={0.12} roughness={0.07} transparent opacity={0.28} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[-2.65, -2.12, 0]}>
        <torusGeometry args={[0.28, 0.045, 16, 48]} />
        <meshStandardMaterial color="#d9bd83" metalness={0.88} roughness={0.18} />
      </mesh>
      <group position={[1.45, -2.94, 0]} rotation={[0, 0, -0.035]}>
        <mesh receiveShadow>
          <boxGeometry args={[5.55, 0.14, 1.02]} />
          <meshStandardMaterial color="#34382f" metalness={0.78} roughness={0.28} />
        </mesh>
        {[-0.47, 0.47].map((z) => (
          <mesh key={z} position={[0, 0.12, z]}>
            <boxGeometry args={[5.55, 0.22, 0.055]} />
            <meshStandardMaterial color="#c9ad72" metalness={0.82} roughness={0.2} />
          </mesh>
        ))}
        {PREVIEW_DRAW.map((number, index) => {
          const lit = elapsed >= drawDelaySeconds(index) + 2.35;
          return (
            <group key={number} position={[-1.95 + index * 0.65, 0.23, 0]}>
              <mesh>
                <cylinderGeometry args={[0.23, 0.23, 0.035, 32]} />
                <meshStandardMaterial
                  color={index === 6 ? "#8b382d" : "#b99a61"}
                  emissive={lit ? (index === 6 ? "#ff4b32" : "#d7a93e") : "#000000"}
                  emissiveIntensity={lit ? 1.15 : 0}
                  metalness={0.7}
                  roughness={0.25}
                />
              </mesh>
              <mesh position={[0, 0.18, 0.31]}>
                <planeGeometry args={[0.62, 0.34]} />
                <meshBasicMaterial
                  map={slotTextures[index]}
                  transparent
                  opacity={lit ? 1 : 0.68}
                  side={THREE.DoubleSide}
                />
              </mesh>
            </group>
          );
        })}
      </group>
      {/* 球倉底座支撐：取消原本懸空的橫向平台與裝飾桿 */ }
      <mesh position={[-2.65, -3.12, 0]} castShadow>
        <cylinderGeometry args={[1.18, 1.42, 0.28, 64]} />
        <meshStandardMaterial color="#34382f" metalness={0.82} roughness={0.3} />
      </mesh>
      <mesh position={[-2.65, -3.29, 0]}>
        <cylinderGeometry args={[1.42, 1.48, 0.1, 64]} />
        <meshStandardMaterial color="#b99a61" metalness={0.86} roughness={0.22} />
      </mesh>
    </>
  );
}

export default function LotteryMachine3D({
  onStart,
  onStop,
  onReveal,
}: {
  onStart?: () => void;
  onStop?: () => void;
  onReveal?: (number: number, drawIndex: number) => void;
}) {
  const [active, setActive] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setDate(new Date()), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  const start = () => {
    setElapsed(0);
    setPulse((value) => value + 1);
    setActive(true);
  };
  const stop = () => setActive(false);

  return (
    <div className="lc-physics-machine">
      <div className="lc-physics-canvas">
        <Canvas shadows dpr={[1, 1.5]} camera={{ position: [0.1, 0.1, 13.2], fov: 43 }} gl={{ antialias: true, alpha: true }}>
          <color attach="background" args={["#0c1a12"]} />
          <MachineScene active={active} pulse={pulse} date={date} elapsed={elapsed} onReveal={(number, index) => onReveal?.(number, index)} />
        </Canvas>
        <div className="lc-machine-engraving">TAIWAN LOTTO · 49 NUMBER BALLS · FIVE ELEMENTS & GANZHI ORDER</div>
        <div className="lc-rack-caption">49 顆號碼球 · 依號碼順序排列 · 立春後自動更新五行干支</div>
      </div>
      <div className="lc-physics-controls">
        <div className="lc-physics-status">
          <span className={active ? "lc-physics-led active" : "lc-physics-led"} />
          <div>
            <b>{active ? "49 顆球快速入倉並按重力攪動" : "待機 · 49 顆球依序整齊排列"}</b>
            <small>{active ? `球體約 6 秒完成入倉，依序攪動及出球 · ${elapsed}s` : "01–49 完整球列 · 天干地支與五行標示"}</small>
          </div>
        </div>
        <div className="lc-physics-actions">
          <button type="button" onClick={() => { onStart?.(); start(); }} disabled={active}>預覽開獎落球與攪球</button>
          <button type="button" className="secondary" onClick={() => { stop(); onStop?.(); }} disabled={!active}>停止預覽</button>
        </div>
      </div>
      <div className="lc-machine-spec">
        <div>
          <span className="lc-spec-kicker">3D RIGID-BODY PHYSICS · GRAVITY 9.81 M/S²</span>
          <b>49 顆球 · 頂部透明吸球管 · 底部逐顆出球坡道</b>
          <small>吸球入倉、低速攪動，出口承接台預留六個平碼與一個特碼位置</small>
        </div>
        <div className="lc-spec-count"><strong>49</strong><span>NUMBER BALLS</span></div>
      </div>
      <p className="lc-physics-note">目前按鈕用於前端機構預覽；坡道上的七個球位僅展示六個平碼與特碼的排列方式，不代表實際開獎結果。正式版將由伺服器獎期事件啟動，並以鏈上 VRF 驗證結果驅動逐顆出球。</p>
    </div>
  );
}
