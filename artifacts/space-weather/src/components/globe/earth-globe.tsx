import { Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Line, OrbitControls, Stars, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { latLonToVec, SEV_HEX, type Sev } from "@/lib/sw";

export interface Layers {
  aurora: boolean;
  hf: boolean;
  polar: boolean;
  markers: boolean;
  orbits: boolean;
  sats: boolean;
  tec: boolean;
}

export interface GlobeSat {
  id: string;
  color: string;
  synthetic: boolean;
  selected: boolean;
  pos: [number, number, number];
}

export interface GlobeCommand {
  type: "zoomIn" | "zoomOut" | "reset";
  n: number;
}

export interface GlobeProps {
  sun: { lat: number; lon: number };
  aurora: number[][];
  layers: Layers;
  rSeverity: number; // 0..1
  sSeverity: number; // 0..1
  schematicBoundaryLat: number | null;
  gpsSev: Sev;
  dragSev: Sev;
  orbitSev: { leo: Sev; meo: Sev; geo: Sev };
  autoRotate: boolean;
  command: GlobeCommand | null;
  sats: GlobeSat[];
  track: [number, number, number][] | null;
  trackColor: string;
  onSelectSat: (id: string) => void;
  tec: number[][] | null;
  tecMax: number;
}

const BASE = import.meta.env.BASE_URL;
const HOME = new THREE.Vector3(...latLonToVec(32, -95, 3.4));

function Earth({ sunDir }: { sunDir: THREE.Vector3 }) {
  const [day, night] = useTexture([`${BASE}textures/earth-blue-marble.jpg`, `${BASE}textures/earth-night.jpg`]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { dayMap: { value: day }, nightMap: { value: night }, sunDir: { value: sunDir.clone() } },
        vertexShader: `varying vec2 vUv; varying vec3 vN; void main(){ vUv=uv; vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
        fragmentShader: `uniform sampler2D dayMap; uniform sampler2D nightMap; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN;
        void main(){ float d=dot(normalize(vN),sunDir); float t=smoothstep(-0.14,0.14,d);
          vec3 dayC=texture2D(dayMap,vUv).rgb*(0.28+0.9*max(d,0.0)); vec3 nightC=texture2D(nightMap,vUv).rgb*vec3(1.25,1.05,0.8)+vec3(0.006,0.01,0.025);
          vec3 c=mix(nightC,dayC,t); float tw=1.0-abs(d)*7.0; c+=vec3(0.35,0.18,0.05)*max(tw,0.0)*0.18;
          gl_FragColor=vec4(c,1.0);}`,
      }),
    [day, night], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    mat.uniforms.sunDir.value.copy(sunDir);
  }, [sunDir, mat]);
  return (
    <mesh material={mat}>
      <sphereGeometry args={[1, 96, 96]} />
    </mesh>
  );
}

function Atmosphere() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.0); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv;}`,
        fragmentShader: `varying vec3 vN; varying vec3 vV; void main(){ float f=pow(0.72-dot(vN,vV),3.0); gl_FragColor=vec4(0.3,0.55,1.0,1.0)*clamp(f,0.0,1.0)*1.4;}`,
      }),
    [],
  );
  return (
    <mesh material={mat} scale={1.12}>
      <sphereGeometry args={[1, 64, 64]} />
    </mesh>
  );
}

function RiskShell({ sunDir, hf, polar }: { sunDir: THREE.Vector3; hf: number; polar: number }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { sunDir: { value: new THREE.Vector3() }, hf: { value: 0 }, polar: { value: 0 }, time: { value: 0 } },
        vertexShader: `varying vec3 vN; void main(){ vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
        fragmentShader: `uniform vec3 sunDir; uniform float hf; uniform float polar; uniform float time; varying vec3 vN;
          void main(){ vec3 n=normalize(vN); float d=dot(n,sunDir);
            float pulse=0.85+0.15*sin(time*1.6);
            float a1=hf*smoothstep(0.05,0.85,d)*0.62*pulse;
            float lat=degrees(asin(clamp(n.y,-1.0,1.0)));
            float a2=polar*smoothstep(56.0,68.0,abs(lat))*0.55;
            float scan=0.08*step(0.5,fract(lat*0.5));
            a2*= (1.0+scan);
            vec3 c1=vec3(1.0,0.42,0.12); vec3 c2=vec3(0.75,0.35,1.0);
            float a=max(a1,a2); if(a<0.003) discard;
            vec3 c=(c1*a1+c2*a2)/(a1+a2+1e-4);
            gl_FragColor=vec4(c,a);}`,
      }),
    [],
  );
  useEffect(() => {
    mat.uniforms.sunDir.value.copy(sunDir);
    mat.uniforms.hf.value = hf;
    mat.uniforms.polar.value = polar;
  }, [sunDir, hf, polar, mat]);
  useFrame((_, dt) => {
    mat.uniforms.time.value += dt;
  });
  return (
    <mesh material={mat} scale={1.006}>
      <sphereGeometry args={[1, 96, 96]} />
    </mesh>
  );
}

function glowSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function AuroraPoints({ coords }: { coords: number[][] }) {
  const sprite = useMemo(glowSprite, []);
  const geo = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    for (const t of coords) {
      if (t.length < 3) continue;
      const [lonRaw, lat, p] = t;
      if (p < 3) continue;
      const lon = lonRaw > 180 ? lonRaw - 360 : lonRaw;
      pos.push(...latLonToVec(lat, lon, 1.018));
      const k = Math.min(p / 70, 1);
      c.setHSL(0.42 - k * 0.42, 0.95, 0.3 + k * 0.25);
      const s = 0.25 + k * 0.9;
      col.push(c.r * s, c.g * s, c.b * s);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [coords]);
  return (
    <points geometry={geo}>
      <pointsMaterial
        size={0.055}
        map={sprite}
        vertexColors
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        sizeAttenuation
      />
    </points>
  );
}

function TecPoints({ grid, max }: { grid: number[][]; max: number }) {
  const sprite = useMemo(glowSprite, []);
  const geo = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    for (const t of grid) {
      if (t.length < 3) continue;
      const [lonRaw, lat, v] = t;
      const lon = lonRaw > 180 ? lonRaw - 360 : lonRaw;
      const k = Math.min(Math.max(v / Math.max(max, 1), 0), 1);
      if (k < 0.08) continue;
      pos.push(...latLonToVec(lat, lon, 1.01));
      c.setHSL(0.6 - k * 0.6, 0.85, 0.35 + k * 0.2);
      const s = 0.18 + k * 0.6;
      col.push(c.r * s, c.g * s, c.b * s);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [grid, max]);
  return (
    <points geometry={geo}>
      <pointsMaterial size={0.11} map={sprite} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

function SatMarker({ s, onSelect }: { s: GlobeSat; onSelect: (id: string) => void }) {
  const r = s.selected ? 0.022 : 0.012;
  return (
    <group position={s.pos}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelect(s.id);
        }}
        onPointerOver={() => (document.body.style.cursor = "pointer")}
        onPointerOut={() => (document.body.style.cursor = "")}
      >
        {s.synthetic ? <octahedronGeometry args={[r * 1.6]} /> : <sphereGeometry args={[r, 10, 10]} />}
        <meshBasicMaterial color={s.color} wireframe={s.synthetic} />
      </mesh>
      {s.selected && (
        <Billboard>
          <mesh>
            <ringGeometry args={[0.04, 0.047, 40]} />
            <meshBasicMaterial color="#e8eefc" transparent opacity={0.9} side={THREE.DoubleSide} />
          </mesh>
        </Billboard>
      )}
    </group>
  );
}

function latRing(lat: number, r = 1.012): [number, number, number][] {
  const pts: [number, number, number][] = [];
  for (let lon = -180; lon <= 180; lon += 4) pts.push(latLonToVec(lat, lon, r));
  return pts;
}

function LatMarkers({ lats, color, dashed }: { lats: number[]; color: string; dashed?: boolean }) {
  return (
    <>
      {lats.map((l) => (
        <Line
          key={l}
          points={latRing(l)}
          color={color}
          lineWidth={1.4}
          dashed={dashed}
          dashSize={0.04}
          gapSize={0.03}
          transparent
          opacity={0.85}
        />
      ))}
    </>
  );
}

function OrbitRing({ radius, incl, node, color, speed }: { radius: number; incl: number; node: number; color: string; speed: number }) {
  const sat = useRef<THREE.Mesh>(null);
  const pts = useMemo(() => {
    const out: [number, number, number][] = [];
    for (let a = 0; a <= 360; a += 3) {
      const r = (a * Math.PI) / 180;
      out.push([Math.cos(r) * radius, 0, Math.sin(r) * radius]);
    }
    return out;
  }, [radius]);
  useFrame(({ clock }) => {
    if (!sat.current) return;
    const a = clock.elapsedTime * speed;
    sat.current.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  });
  return (
    <group rotation={[0, (node * Math.PI) / 180, 0]}>
      <group rotation={[(incl * Math.PI) / 180, 0, 0]}>
        <Line points={pts} color={color} lineWidth={1.2} transparent opacity={0.7} />
        <mesh ref={sat}>
          <sphereGeometry args={[0.018, 10, 10]} />
          <meshBasicMaterial color={color} />
        </mesh>
      </group>
    </group>
  );
}

function CameraRig({ command, autoRotate }: { command: GlobeCommand | null; autoRotate: boolean }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  useEffect(() => {
    if (!command) return;
    if (command.type === "reset") {
      camera.position.copy(HOME);
      controls?.target.set(0, 0, 0);
    } else {
      const f = command.type === "zoomIn" ? 0.8 : 1.25;
      const len = THREE.MathUtils.clamp(camera.position.length() * f, 1.5, 9);
      camera.position.setLength(len);
    }
    controls?.update();
  }, [command, camera, controls]);
  return <OrbitControls makeDefault enablePan={false} minDistance={1.5} maxDistance={9} autoRotate={autoRotate} autoRotateSpeed={0.35} enableDamping />;
}

export default function EarthGlobe(p: GlobeProps) {
  const sunDir = useMemo(() => new THREE.Vector3(...latLonToVec(p.sun.lat, p.sun.lon, 1)).normalize(), [p.sun.lat, p.sun.lon]);
  return (
    <Canvas camera={{ position: HOME.toArray(), fov: 40, near: 0.05, far: 200 }} dpr={[1, 2]} gl={{ antialias: true }}>
      <color attach="background" args={["#04070e"]} />
      <Stars radius={60} depth={30} count={2500} factor={3} fade speed={0.4} />
      <Suspense fallback={null}>
        <Earth sunDir={sunDir} />
      </Suspense>
      <Atmosphere />
      {(p.layers.hf || p.layers.polar) && (
        <RiskShell sunDir={sunDir} hf={p.layers.hf ? p.rSeverity : 0} polar={p.layers.polar ? p.sSeverity : 0} />
      )}
      {p.layers.aurora && <AuroraPoints coords={p.aurora} />}
      {p.layers.aurora && p.schematicBoundaryLat != null && (
        <LatMarkers lats={[p.schematicBoundaryLat, -p.schematicBoundaryLat]} color="#f5a524" dashed />
      )}
      {p.layers.markers && (
        <>
          <LatMarkers lats={[62, -62, 15, -15]} color={SEV_HEX[p.gpsSev]} dashed />
          <LatMarkers lats={[72, -72]} color={SEV_HEX[p.dragSev]} />
        </>
      )}
      {p.layers.tec && p.tec && <TecPoints grid={p.tec} max={p.tecMax} />}
      {p.layers.sats && p.sats.map((s) => <SatMarker key={s.id} s={s} onSelect={p.onSelectSat} />)}
      {p.layers.sats && p.track && p.track.length > 1 && <Line points={p.track} color={p.trackColor} lineWidth={1.3} transparent opacity={0.75} />}
      {p.layers.orbits && (
        <>
          <OrbitRing radius={1.14} incl={51.6} node={20} color={SEV_HEX[p.orbitSev.leo]} speed={0.6} />
          <OrbitRing radius={1.85} incl={55} node={-40} color={SEV_HEX[p.orbitSev.meo]} speed={0.22} />
          <OrbitRing radius={2.6} incl={0} node={0} color={SEV_HEX[p.orbitSev.geo]} speed={0.08} />
        </>
      )}
      <CameraRig command={p.command} autoRotate={p.autoRotate} />
    </Canvas>
  );
}
