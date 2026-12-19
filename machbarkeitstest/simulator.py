"""Spielt Testdaten unter eigenem Namen vor, um die App ohne LMU zu prüfen.

Nutzt "LMU_Data_Pitwall_Test", nie den echten Namen "LMU_Data" – so wird nie in
den Speicher des Spiels geschrieben. Prüfen mit:
    node test/engine-sim.js
Ablauf (ca. 40 s): Runden zählen hoch, Tank sinkt, Boxenstopp mit
Fahrerwechsel Alex -> Ben.
"""
import ctypes as C
import ctypes.wintypes as W
import sys
import time

import lmu_struct as S

k32 = C.WinDLL("kernel32", use_last_error=True)
k32.CreateFileMappingW.restype = W.HANDLE
k32.CreateFileMappingW.argtypes = [W.HANDLE, C.c_void_p, W.DWORD, W.DWORD, W.DWORD, W.LPCWSTR]
k32.MapViewOfFile.restype = C.c_void_p
k32.MapViewOfFile.argtypes = [W.HANDLE, W.DWORD, W.DWORD, W.DWORD, C.c_size_t]
INVALID_HANDLE_VALUE = W.HANDLE(-1)
SIZE = C.sizeof(S.LMUData)
NAME = "LMU_Data_Pitwall_Test"


def main(seconds=40):
    h = k32.CreateFileMappingW(INVALID_HANDLE_VALUE, None, 0x04, 0, SIZE, NAME)
    if not h or C.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        sys.exit(f"{NAME} gibt es schon (läuft der Simulator doppelt?). Abbruch.")
    view = k32.MapViewOfFile(h, 0x0002, 0, 0, SIZE)  # FILE_MAP_WRITE
    d = S.LMUData.from_address(view)

    si = d.scoring.scoringInfo
    si.mTrackName = b"Watkins Glen"
    si.mSession = 10
    si.mGamePhase = 5
    si.mEndET = 6 * 3600 - 1200  # Rennen läuft seit 20 min (6-h-Rennen)
    si.mNumVehicles = 3
    si.mInRealtime = False
    si.mGameMode = 2
    d.telemetry.activeVehicles = 3
    d.telemetry.playerHasVehicle = False
    cars = [(0, "Fremder A", "Team X #7", "Hypercar", 1),
            (1, "Alex", "Team 1 #23", "Hypercar", 2),
            (2, "Fremder B", "Team Y #50", "LMP2", 3)]
    for i, (vid, drv, veh, cls, place) in enumerate(cars):
        v = d.scoring.vehScoringInfo[i]
        v.mID, v.mDriverName, v.mVehicleName = vid, drv.encode(), veh.encode()
        v.mVehicleClass, v.mPlace, v.mControl = cls.encode(), place, 2
        d.telemetry.telemInfo[i].mID = vid
    team, tel = d.scoring.vehScoringInfo[1], d.telemetry.telemInfo[1]
    tel.mFuelCapacity = 90.0
    tel.mFrontTireCompoundName = b"Medium"
    tel.mRearTireCompoundName = b"Medium"

    print(f"Simulator läuft {seconds} s …")
    for s in range(seconds):
        si.mSessionTimeRemaining = 3600.0 - s
        team.mTotalLaps = 10 + s // 4
        team.mLastLapTime = 102.4 + (s % 3) * 0.1
        fuel = 0.8 - s * 0.01 if s < 25 else 1.0 - (s - 25) * 0.01
        team.mFuelFraction = int(max(fuel, 0) * 255)
        tel.mFuel = max(fuel, 0) * 90
        tel.mVirtualEnergy = max(fuel, 0)
        for w in range(4):
            tel.mWheel[w].mWear = 0.02 * (s % 25)
            tel.mWheel[w].mTemperature[1] = 273.15 + 85
        # Boxenstopp bei s=20..25, dabei Fahrerwechsel
        # LMU meldet „steht“ (3) nicht immer – hier nur über die Geschwindigkeit erkennbar.
        team.mPitState = {20: 1, 21: 2, 22: 2, 23: 2, 24: 4}.get(s, 0)
        team.mInPits = 21 <= s <= 24
        team.mLocalVel.z = 0.0 if s in (22, 23) else (20.0 if 21 <= s <= 24 else 60.0)
        # Schaden: ein Einschlag bei s=30 (vorn), bei s=33 mehr (hinten) – soll ein Vorfall bleiben.
        if s >= 30: tel.mDentSeverity[0] = 1
        if s >= 33: tel.mDentSeverity[4] = 1
        # Zieleinlauf: ab s=38 meldet LMU das Teamauto „im Ziel“.
        team.mFinishStatus = 1 if s >= 38 else 0
        if s == 23:
            team.mDriverName = b"Ben"
            team.mNumPitstops = 1
        si.mCurrentET = float(s)
        time.sleep(1)
    print("Simulator fertig.")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
