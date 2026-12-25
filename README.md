# Rust & Fury — 3D Desert Canyon Racer

Mad Max-style 3D desert canyon racing game built in **Three.js** with 12 photorealistic rendering techniques.

## Quick Play (Download & Open)
Simply download [`dist/index.html`](dist/index.html) and open it in any modern browser — **zero installation, zero server, zero external CDN needed!**

## Controls
- **Arrow Keys** (`↑` `↓` `←` `→`): Drive & steer
- **Space**: Nitro boost

## Local Development
```bash
npm install
npm run dev
```

## Build Single-File Bundle
```bash
npm run build
```
Outputs the self-contained bundle to `dist/index.html`.

## 12 Rendering Techniques Included
1. Procedural noise sand texture (domain-warped FBM wind ripples, grit, roughness, AO)
2. Normal mapping for cracks in boulders & canyon cliffs (dual Voronoi fractures + Sobel normal map)
3. Roughness & metalness maps separating chrome shine from matte rust (with baked desert sky PMREM reflections)
4. Ambient occlusion darkening panel seams, rock cracks, cliff bases & vehicle contact shadows
5. Soft directional shadows (`2048×2048` `PCFSoftShadowMap`) tracking the player buggy
6. Backlit subsurface scattering on the tattered red flag
7. Planar reflections (`THREE.Reflector`) on oasis water & wet shorelines
8. Animated water caustics rippling over sunken cracked boulders
9. Fresnel rim light tracing steel spikes, roll cage, and car body edges
10. Volumetric height-exponential desert dust fog + forward sun scattering shafts
11. HDR emissive bloom (`UnrealBloomPass`) on exhaust flames, nitro jets, headlights & gantry fire braziers
12. ACES filmic tone mapping (`OutputPass`) balancing the whole image
