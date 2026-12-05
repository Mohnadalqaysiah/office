# Avatar Animation Compatibility

One skeleton (`VC-Humanoid-v1`), one animation library, every body and outfit. No per-clothing animation sets.

## 1. Required animations and their source

| Animation | Clip (shared library) | Procedural layer on top |
|---|---|---|
| Idle (standing) | `idle_stand_01..03` (variations, randomised offset) | head look-at, breathing amplitude |
| Walking | `walk_01` (in place), speed-matched to root motion 1.3 m/s | stride scaling with speed |
| Standing | `stand_neutral` | — |
| Sitting (down / up transitions) | `sit_down`, `stand_up` | chair alignment (hip target) |
| Working (seated idle) | `sit_idle_desk` | look at monitor |
| Typing | `sit_type_loop` | **hand IK to keyboard position** from the desk asset |
| Meeting | `sit_talk_01..02`, `stand_talk_01` | gesture variety, look at speaker |
| Break | `stand_coffee`, `sit_relax`, `phone_stand` | — |
| Entering office | `walk_01` + door logic | — |
| Leaving office | `walk_01` | — |
| Expressions | head blend shapes (neutral / smile / focused / talk visemes later) | — |

* Source: the clips are authored or bought on `VC-Humanoid-v1` (or a Mixamo-named rig and retargeted once in Blender), exported as glTF animation-only files under `assets/global/animations/vc-humanoid-v1/`, and loaded once.
* In Babylon: one `AnimationGroup` per clip is **retargeted to each avatar by bone name** (`animationGroup.clone(name, target => avatarBones[target.name])`). Clips are shared; there are no per-avatar keyframe copies beyond the bindings.
* Blending: the `AnimationController` uses weighted groups with 0.3–0.5 s cross-fades (`enableBlending`, `blendingSpeed`) and an explicit state machine driven by the semantic presence state (same mapping as today's `targetFor`).

## 2. The existing procedural pose layer is kept

The current prototype poses avatars with direction targets (`buildRig`, `applyPose`, `POSES`). It works across three unrelated rigs. In production it becomes a **correction layer applied after the clip each frame**:

* Sitting: moves the hips to the seat height of *this* chair, which clips can't know.
* Typing: arm and hand directions or IK to the actual keyboard on *this* desk.
* Look-at: head and neck toward the monitor, the speaker or the camera in the Studio.
* Fallback: if a clip fails to load, the procedural pose still gives a correct posture (the office never shows a T-pose).

## 3. How clothing follows animation

* **Skinned garments** (thobe, abaya, suits, shirts, hijab, shemagh): skinned to the same bones and bound to the avatar's skeleton at runtime. They deform with every clip automatically.
* **Rigid accessories** (agal, glasses, watch, badge): parented to a bone (`Head`, `LeftHand`, `Spine2`) with an offset from the asset metadata.
* **Long garments** (thobe, abaya, kandura, bisht):
  * Skirt vertices are weighted to *both* `UpLeg` bones with a smooth falloff toward the centre seam, plus the optional `skirt_*` bones.
  * The `skirt_*` bones are driven by a cheap **procedural secondary motion** (spring-damper on bone rotation from hip velocity and leg angles), so the hem swings when walking and drapes over the knees when sitting.
  * A **sitting corrective:** a blend shape `sit_drape` on the garment, weighted by the thigh pitch angle, reshapes the lap and prevents the cloth splitting between the legs.
  * No real-time cloth simulation for many avatars: too costly on phones. In the Studio only, an optional light verlet cloth on the bisht and shemagh tails can be enabled.
* **Shemagh / ghutra tails:** 2–3 bone chains per side with the same spring-damper secondary motion.

## 4. Compatibility test matrix (automated, CI)

For each `{body: male, female} × {build: slim, regular, broad} × {height: short, tall} × {garment}`, render these poses headless:

`a-pose, idle, walk@0.25, walk@0.75, sit_down@1.0, sit_type, sit_talk, stand_coffee, phone_stand`

Checks:

1. **Penetration:** ray samples from body skin outward. Hits behind the cloth surface count as intrusions. The threshold is < 0.5 % of samples, and never on the face or hands.
2. **Stretch:** garment edge length ratio vs rest ≤ 1.35 (catches tearing between the legs on long garments).
3. **Bone binding:** all garment bones resolve on the target skeleton.
4. **Visual snapshot diff** against approved baselines (Playwright + pixelmatch), stored per asset version.

The same harness exists already in prototype form: the current poses were verified on three rigs in headless Chrome, and those screenshots were used to tune the poses.

## 5. Performance

* One skeleton per avatar. Clips are shared. Matrices go through `skeleton.useTextureToStoreBoneMatrices = true` (GPU bone textures).
* **Animation LOD:** avatars beyond 20 m update at 15 Hz. Beyond 40 m, the pose is frozen when the state is stationary (seated working). Off-screen avatars are not animated.
* Procedural layer cost: about 20 bones × 2 quaternion ops per avatar per frame (measured in the prototype as negligible against rendering).
* The real crowd limit is measured per device class (MULTI_TENANT_ARCHITECTURE.md §8), not assumed.
