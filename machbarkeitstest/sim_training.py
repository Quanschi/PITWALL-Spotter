"""Spielt eine Trainingssitzung unter eigenem Namen vor (nie "LMU_Data").

Eigenes Auto fährt 100x pro Sekunde auf einer Kreisstrecke: Start in der Box
(Out-Lap), Laps von ca. 12 s, Lap 3 mit Track Limits, ab ca. 50 s wieder in
der Box (pausiert). Aufruf: python sim_training.py 60
"""
import ctypes as C
import ctypes.wintypes as W
import math
import sys
import time

import lmu_struct as S

k32 = C.WinDLL("kernel32", use_last_error=True)
k32.CreateFileMappingW.restype = W.HANDLE
k32.CreateFileMappingW.argtypes = [W.HANDLE, C.c_void_p, W.DWORD, W.DWORD, W.DWORD, W.LPCWSTR]
k32.MapViewOfFile.restype = C.c_void_p
k32.MapViewOfFile.argtypes = [W.HANDLE, W.DWORD, W.DWORD, W.DWORD, C.c_size_t]
NAME = "LMU_Data_Pitwall_Test"
LAP_S, R = 12.0, 300.0


def main(seconds=60):
    h = k32.CreateFileMappingW(W.HANDLE(-1), None, 0x04, 0, C.sizeof(S.LMUData), NAME)
    if not h or C.get_last_error() == 183:
        sys.exit(f"{NAME} gibt es schon. Abbruch.")
    d = S.LMUData.from_address(k32.MapViewOfFile(h, 0x0002, 0, 0, C.sizeof(S.LMUData)))
    si = d.scoring.scoringInfo
    si.mTrackName, si.mSession, si.mGamePhase, si.mNumVehicles, si.mInRealtime = b"Watkins Glen", 1, 5, 2, True
    d.telemetry.activeVehicles, d.telemetry.playerHasVehicle, d.telemetry.playerVehicleIdx = 2, True, 0
    me, other = d.scoring.vehScoringInfo[0], d.scoring.vehScoringInfo[1]
    me.mID, me.mDriverName, me.mVehicleName, me.mIsPlayer, me.mControl = 5, b"Alex", b"BMW M4 LMGT3", True, 0
    other.mID, other.mDriverName, other.mVehicleName, other.mControl = 6, b"Fremder", b"Porsche", 2
    t = d.telemetry.telemInfo[0]
    t.mID, t.mFuelCapacity, t.mFuel, t.mVirtualEnergy, t.mVehicleName = 5, 100.0, 14.0, 0.14, b"BMW M4 LMGT3"
    print(f"Trainings-Simulator läuft {seconds} s …")
    t0 = time.perf_counter()
    lap, lap_start, last = 0, 0.0, 0.0
    while True:
        now = time.perf_counter() - t0
        if now > seconds:
            break
        in_box = now < 2.0 or now > seconds - 10
        if not in_box and now - lap_start >= LAP_S:
            last = now - lap_start
            me.mLastSector1, me.mLastSector2, me.mLastLapTime = last * 0.32, last * 0.66, last
            lap += 1
            lap_start = now
        into = now - lap_start
        a = 2 * math.pi * into / LAP_S
        speed = 0 if in_box else 2 * math.pi * R / LAP_S * (0.85 + 0.15 * math.cos(3 * a))
        t.mElapsedTime, t.mLapStartET, t.mLapNumber = now, lap_start, lap
        t.mPos.x, t.mPos.z = R * math.cos(a), R * math.sin(a)
        t.mLocalVel.z = -speed
        t.mUnfilteredThrottle = 0.0 if in_box else max(0.0, math.cos(3 * a))
        t.mUnfilteredBrake = 0.0 if in_box else max(0.0, -math.cos(3 * a))
        t.mUnfilteredSteering = 0.0 if in_box else 0.3 * math.sin(3 * a)
        t.mGear = 0 if in_box else 3 + int(2 * (1 + math.cos(3 * a)))
        t.mEngineRPM = 4000 + 3000 * max(0.0, math.cos(3 * a))
        t.mLapInvalidated = lap == 3 and into > 5
        t.mFuel = max(0.0, 14.0 - now * 0.05)
        t.mVirtualEnergy = t.mFuel / 100
        for w in range(4):
            t.mWheel[w].mWear = 1 - now * 0.001
            t.mWheel[w].mTemperature[1] = 273.15 + 80 + 5 * math.sin(now)
        me.mInPits, me.mTotalLaps, me.mLapDist = in_box, lap, (into / LAP_S) * 2 * math.pi * R
        si.mCurrentET = now
        time.sleep(0.01)
    print("Simulator fertig.")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 60)
