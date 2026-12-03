# TODO 3

Built on 2026-11-27 (S4, Thursday) from `TODO_2.md`, `WBS_FloatSat_v0.3.md` and the code at
`c758083` **plus the uncommitted working tree** (photo refactor into `floatsat_core_photo.c`, new
`floatsat_common.h`, `LOG_ON_ERR` change, ESP32 UART RX pin 4 → 19). Checked by reading the code only:
nothing was built or run. IDs in brackets are WBS IDs.

Scope (unchanged from TODO 2):
- **BNO085 is out.** LSM9DS1 + Fusion AHRS is final. Dropped: ADC-12, ADC-14, ADC-15, ADC-16 and the
  BNO085 parts of ADC-05, EPS-02, PCB-02, PCB-04, PCB-05. ADC-13 (IMU abstraction) is optional.
- **OTA is lowest priority**, except reserving the bootloader pins on the PCB.

Priorities: **P0** = broken now or blocks other work · **P1** = needed for the missions/defense ·
**P2** = quality, do if time allows · **P3** = OTA. Owner: M = Miguel, A = Axel.

Deadlines: end of features **S7 (Dec 20, ~3.5 weeks left)** · technical freeze end of S9 (Jan 10) ·
defense S11.

---

## Where the WBS stands now

| Area | WBS v0.3 (Nov 16) | Now (Nov 27) |
|---|---|---|
| Base firmware | Green, no CRC/mutex | Same. Boot bug fixed. Init no longer halts in `main` |
| ADCS | Green/amber, no override | Override done (ω failsafe + wheel saturation P-01). Anti-windup still missing |
| Mission 0 | Amber | Same: no ACK/NACK, no range validation, no telemetry-rate command |
| Mission 2 (STM32) | Amber | Mostly done: delete-after-take, fail callback, timeout, spacing check, mission command mask |
| Mission 2 (ESP32) | Skeleton | JPEG over WS works with the test image; real OV2640 still off |
| Mission 1 | Red | Amber/red: FSM written in `Core_Mission_Sunchaser`, not tested, has bugs (see P0) |
| WiFi link | Amber | AP + mDNS done, desync fixed, credentials in Kconfig. WS client cleanup open |
| GS | No evidence | A GUI exists outside the repo (telemetry was changed to match it in `c758083`) |
| OTA | Red | Red (P3, as planned) |
| PCB / EPS | No evidence | No evidence in repo |

---

## P0 - Broken now / blocking

- [ ] **Sunchaser bugs found while reviewing** [PAY-03] (M). All in `CubeIDE/App/Src/floatsat_core.c`:
  - `light_detected` sums `S[0] + S[2] + S[2]`; the middle sensor `S[1]` is never used.
  - `is_light_acquired` never updates `e_light_prev`, so `delta_e` is always `e_light - 0`. It also
    compares a signed delta (`delta_e < min_delta`), so any decreasing error counts as "stable".
    Probably wants `fabsf(delta_e)`.
  - The `static` locals in `is_light_acquired` (`stable_time_ms`) are never reset when the state
    changes, so a stale count carries over after LOST → SEARCH → ACQUIRE.
  - `SUN_LOST` writes `control->target_angle` without the critical section that the other states use.
  - `Core_Update`: `case MISSION_ID_SUNCHASER` has no `break` (harmless today because it falls into
    `default: break`, but fragile).
- [ ] **Init flag copy-paste** [CDH-06] (M). `floatsat_init.c:273` uses `INIT_FLAG_TELECOMMAND` for the
      light sensor; it should be `INIT_FLAG_LIGHT_SENSOR`. Today a light sensor failure is invisible
      and `init_mask` never reaches `INIT_MASK_ALL_PASSED`, so `FloatSat_Init` always returns
      `ERR_INIT_FAILURE`.
- [ ] **I2C mutex** [CDH-01] (M). `floatsat_control.c:290` TODO. `fs_i2c_handle_t.mutex` is declared and
      unused. This is more urgent now: `LightSensor_ReadAll` is called from the **Core task** while the
      **Control task** reads the IMU. Check whether they share the bus; if they do, this must be done
      before testing M1.
- [ ] **Anti-windup** [ADC-06] (M). Still open (`floatsat_control.c:410` TODO,
      `CONTROL_MAX_INTEGRAL` in `floatsat_control.h:42` has no value). The failsafes now `memset` the
      control vars, which is good, but `u_I` is still unbounded in normal operation and is not reset on
      `control` enable/disable or a target change.
- [ ] **ESP32 WebSocket client cleanup** (M). Unchanged: `clients[]` slots are never freed and every
      send goes to `clients[0]`. After a PC-side reconnect data goes to a dead socket; after 4
      reconnects nobody gets data. Matters more now that a separate GS GUI connects too.
- [ ] **Commit the working tree** (M). The photo refactor, `floatsat_common.h`, the `.ioc`/GPIO changes
      and the ESP32 UART pin change (RX 4 → 19) are uncommitted. Build, boot on the bench, commit.

## P1 - Safety (ADCS override) [ADC-10]

- [x] Angular velocity failsafe with hysteresis (resets vars, default gains, back to 0°).
- [x] Wheel saturation detection + recovery procedure P-01.
- [ ] Send the failsafe / P-01 events in telemetry and blink the red LED (`floatsat_control.c:176`
      TODO: "Have the Core read the state and blink the LED").
- [ ] `is_stationary` uses one `static` counter for two different signals (body ω in `RW_SAT`, wheel
      speed in `RW_SAT_RECOVERY`). It works by luck of the state order; give each caller its own
      counter.
- [ ] ω threshold value: still TBD in REQ1.2; pick it from the air tests and record it [ADC-03].
- [ ] Suggested: stop the motor if no command/heartbeat arrives from the GS for N seconds.

## P1 - Core, commands and missions framework

- [x] Mission FSM, safe mission change, allowed commands per mission [CDH-03].
- [x] Status LEDs (`c758083`).
- [~] Graceful init [CDH-06]: `main` now ignores the return of `FloatSat_Init` (`(void)ret`) instead
      of calling `Error_Handler`, and there is an `init_mask`. **Remaining:** fix the flag bug above,
      report the mask (which peripheral failed) in a log/telemetry packet, and actually go to a
      degraded/SAFE state instead of running as if all is fine.
- [~] Refactor for cleaner flow (TODO.md "NEXT 2"): photo code moving to `floatsat_core_photo.c` with
      `photo_mission_t`. Finish and commit it. `floatsat_core_cmd_handlers.c:54` has an "obsolete" TODO.
- [ ] Command responses [CDH-04]: structured ACK/NACK with error code; validate ranges before applying
      (`control` can still be applied half-way); firmware version string.
- [ ] Telemetry rate command for M0 [CDH-05].
- [ ] `shutdown` command [CDH-09].
- [~] Extended telemetry [CDH-08]: slow packet now has mission, gains, Sunchaser state and L/R light.
      **Remaining:** subsystem health / init mask, control state (NOMINAL / RW_SAT / RECOVERY),
      failsafe events, photo results.
- [ ] Telecommand CRC: `floatsat_telecommand.c:161` `#pragma message "CMD Manager CRC not implemented!"`.
      Goes with CDH-02 below.

## P1 - Mission 2 (camera)

STM32:
- [x] Delete entry after take, `photo move` removed, `on_photo_fail`, timeout, spacing validation.
- [NO] Wait for real stability instead of `CORE_PHOTO_PREPARATION_TIME_S` (decided against).
- [ ] Measure the real maneuver time and replace the 10 s placeholder
      (`floatsat_core_types.h:36` TODO).
- [ ] Report photo success/failure to the GS (the refactor comment lists "Report success/failure":
      check that it reaches telemetry, not only a log line).

ESP32:
- [ ] Turn on the real OV2640 driver [PAY-05] (A/M). `#include "Arducam_OV2640.h"` is still commented
      out in `wifi-uart-bridge.c:13`. Test capture, resolution, image size, capture time; SPI `mode` TODO.
- [ ] Camera task stack still 2048 B (`project_defs.h:19`). Raise to 4096, check high-water mark.
- [ ] Photo metadata (list index, timestamp, angle) in the camera header [PAY-06].

## P1 - Mission 1 (Sunchaser)

- [x] Mission skeleton + FSM SEARCH / ACQUIRE / LOST with the light error and K_s (`c758083`).
- [x] Light debug packet (`DEBUG_PACKET_ID_LIGHT`) and L/R values in slow telemetry; decoded in
      `floatsat_term/protocol.py`.
- [ ] Fix the P0 bugs above.
- [ ] `Core_OnLightAcquired` is empty: LED + telemetry flag. Decide if there is a TRACK state separate
      from ACQUIRE (the WBS lists SEARCH, ACQUIRE, TRACK, LOST; the code has no TRACK).
- [ ] Light reads run at the Core rate inside `Core_Mission_Sunchaser`. Confirm the rate is ≥ 10 Hz and
      that the read does not block the Core (VEML7700 integration time) [PAY-01].
- [ ] Mount and characterize the sensors [PAY-02] (A): angle between side sensors, response vs. angle,
      background light. Use it to set `CORE_MIN_LIGHT_THRS`, `CORE_SUNCHASER_K`,
      `CORE_SUNCHASER_MIN_DELTA_E` and the loss timeout.
- [ ] Test with air [PAY-04] (A+M): acquire, track a moving lamp, lose and re-acquire.

## P1 - ADCS with the LSM9DS1

- [x] 0° reference = magnetic north. IMU axis orientation confirmed.
- [ ] Magnetometer calibration with the final mounting; `IMU_MAG_OFFSET` / `IMU_MAG_SCALE` still
      hard-coded and overwritten in `Core_Task` after calibration. Measure the motor's disturbance.
- [ ] Movement check during gyro calibration (`LSM9DS1_stm32.c:137` TODO).
- [ ] Startup checks [ADC-08]: motor/encoder polarity, stuck wheel.
- [ ] Yaw drift over 10 min, motor on and off [ADC-04].
- [ ] Finish air tuning, fix default gains [ADC-09]. Commit sysid CSVs and
      `floatsat_sysid_preliminar_v2.m` to `MATLAB/` (still not in the repo).
- [ ] Control verification [ADC-11]: 12-angle sweep + unstable gains (must trip the override).

## P1 - Link and telemetry

- [ ] CRC16 on the packets [CDH-02]. Still TODO in `floatsat_telemetry.c:471`; ESP32 sets `.crc = 0`.
- [ ] Remove the unused `print_hex` (uncommitted) or use it; it will trigger an unused warning.
- [ ] Link test [COM-07] (A): 30 min at 100 Hz, losses, latency, RSSI and range.
- [ ] Decide the V/I/T route [COM-04] (A+M).
- [ ] INA219 + MCP9808 on the ESP32 [EPS-03] (A).

## P1 - Ground station (A)

- [x] Technology chosen and a GUI exists (telemetry matched to it in `c758083`) [GS-01]. **Record the
      decision** and put the GS code in the repo or link it (WBS risk R9).
- [ ] Screens: telemetry/status [GS-03], M0 [GS-04] (needs ACK/NACK), M1 [GS-05], M2 [GS-06]. Mark
      what the GUI already has.
- [ ] Set the RTC on connect (`sys` command exists).
- [ ] Show failsafe / P-01 / init-failure events once the firmware sends them.

## P1 - Power and PCB (A)

- [ ] Current draw [EPS-01] → power budget [EPS-02].
- [ ] Final pin table [PCB-02]. The ESP32 UART RX just moved to GPIO19: put it in the table. **Reserve
      the bootloader UART (USART1/USART3), BOOT0 and NRST.**
- [ ] PCB-03 → PCB-04 → PCB-05 → PCB-06 → PCB-07 (±1° for 5 min). Late vs. the WBS (layout was S3-S4);
      this is now the critical path for INT-04.

## P1 - Integration and verification (A+M)

- [ ] M0 with air from the GS [INT-02] (WBS week S3: late).
- [ ] Verification plan [INT-03] (WBS week S4: this week).
- [ ] Move everything to the PCB [INT-04] · full missions [INT-05] · 20 boots + 1 h run [INT-06] ·
      regression and tag at the freeze [INT-07].
- [ ] Subsystem failure tests (`TODO.md` NEXT 2). The init mask makes "unplug a sensor and boot" a
      cheap first test.

## P1 - Docs and repo

- [ ] Update the specs. `Telecommand_Specificatioon.md` and `FloatSat_Comms_Specification.md` were last
      touched 2026-10-16: missing photo amount, `sys --invoke-cb`, end markers, camera packets,
      extended/slow/light packets, 500 kbaud, AP + mDNS.
- [ ] Requirements v1.1 [GES-05]: ω threshold, WiFi range, REQ-M1, REQ2.2 → "amount".
- [ ] `decision_log.md` [GES-01] (still missing): 500 kbaud, absolute RTC time, photo amount, AP + mDNS,
      no BNO085, 0° = magnetic north, Fusion AHRS, no stability wait before photos, GS technology.
- [~] Repo cleanup [GES-01]: `CubeIDE/Debug/` removed (`45f0eec`). Still tracked:
      `CubeIDE/trace.bin`, `CubeIDE/logs/log.txt`, `MATLAB/*.asv`, `esp32_out.html`,
      `Python/results.zip`, `Python/.claude/settings.local.json`.
- [ ] Change the old WiFi passwords (still in git history) if the repo is public.
- [ ] Fix the `usart.c` header comment (still says USART1 PB6/PB7; code uses USART2 PA2/PA3).
- [ ] Merge the TODO files: `TODO.md` (root) and the deleted `CubeIDE/TODO.md` overlap; keep one list.
- [ ] Manual [GES-06], final report [GES-07], video and slides [GES-08], student test + rehearsals
      [INT-08].

## P2 - Tests and nice-to-haves

- [ ] Ceedling [CDH-12]: PID/cascade (incl. anti-windup), mission FSM, photo list validation, and now
      the Sunchaser helpers (`light_detected`, `is_light_acquired` would have caught the bugs above).
      Today `CubeIDE/test/` has log, LSM9DS1, parser and vec_math only.
- [ ] Older open unit tests: telemetry, RW control, calibration, IMU conversions.
- [ ] Parser NULL checks (`telecommand_parser.c:241,256`), DMA/parser race
      (`floatsat_telecommand.c:163`), log-buffer-full error (`floatsat_log.c:44`).
- [ ] IMU abstraction [ADC-13] (optional).
- [ ] Verbose error log through telemetry.

## P3 - OTA (last; can be declared out of scope)

- [ ] OTA-01 bootloader UART and pins (pin reservation pulled into PCB-02) · OTA-02 bench test ·
      OTA-03 AN3155 client · OTA-04 full flow · GS-07 screen · OTA-05 10/10 end-to-end.

---

## Done since TODO 2 (2026-11-22 → 2026-11-27)

- Boot bug fully closed (`veml7700_arr[1]` index) [CDH-13]
- Angular velocity failsafe with hysteresis; wheel saturation recovery P-01 (`45f0eec`) [ADC-10]
- Mission FSM with safe change and per-mission command mask (`45f0eec`) [CDH-03]
- Photo: delete after take, `on_photo_fail`, ESP32 timeout, spacing validation, `photo move` removed,
  ESP32 uses `amount` (`45f0eec`) [CDH-10, CDH-11]
- `CubeIDE/Debug/` untracked (`45f0eec`) [GES-01]
- Telemetry reshaped for the GS GUI: extended/slow packet with mission, gains, Sunchaser state and
  light; light debug packet; `floatsat_term` decoder and view updated (`c758083`) [CDH-08]
- Sunchaser skeleton + FSM (`c758083`) [PAY-03]
- Status LEDs (`c758083`)
- `main` no longer halts on an init failure; `init_mask` per module [CDH-06, partial]
- In progress (uncommitted): photo code split into `floatsat_core_photo.c`
