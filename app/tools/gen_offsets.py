"""Erzeugt src/main/lmu/layout.json aus ../machbarkeitstest/lmu_struct.py.
Nur Byte-Positionen und Typen der Felder, die die App liest."""
import ctypes as C, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "machbarkeitstest"))
import lmu_struct as S

def fields(cls, names):
    out = {}
    for n, t, *_ in cls._fields_:
        if n not in names: continue
        f = getattr(cls, n)
        if hasattr(t, "_length_") and t._type_ is C.c_char: kind = ["str", t._length_]
        elif hasattr(t, "_length_"): kind = ["arr", t._type_.__name__, t._length_]
        elif t is S.Vect3: kind = ["vec3"]
        else: kind = [t.__name__]
        out[n] = [f.offset, *kind]
    missing = set(names) - set(out); assert not missing, missing
    return out

VS = ["mID","mDriverName","mVehicleName","mTotalLaps","mFinishStatus","mBestLapTime","mLastLapTime",
      "mNumPitstops","mNumPenalties","mIsPlayer","mControl","mInPits","mPlace","mVehicleClass",
      "mTimeBehindNext","mLapStartET","mPitState","mTimeIntoLap","mEstimatedLapTime","mFlag",
      "mUnderYellow","mInGarageStall","mFuelFraction","mLapDist",
      "mSector","mLastSector1","mLastSector2","mCurSector1","mCurSector2","mBestSector1","mBestSector2","mLocalVel"]
SI = ["mTrackName","mSession","mCurrentET","mEndET","mNumVehicles","mGamePhase","mInRealtime",
      "mPlayerName","mGameMode","mSessionTimeRemaining","mServerName",
      "mDarkCloud","mRaining","mAmbientTemp","mTrackTemp","mWind","mMinPathWetness","mMaxPathWetness","mAvgPathWetness",
      "mCloudCoverage","mTrackLimitsStepsPerPenalty","mTrackLimitsStepsPerPoint"]
TI = ["mID","mLapNumber","mFuel","mFuelCapacity","mDentSeverity","mLastImpactET","mLastImpactMagnitude",
      "mFrontTireCompoundName","mRearTireCompoundName","mVirtualEnergy","mBatteryChargeFraction",
      "mOverheating","mDetached","mScheduledStops","mVehicleName","mWheel",
      "mElapsedTime","mLapStartET","mPos","mLocalVel","mGear","mEngineRPM",
      "mUnfilteredThrottle","mUnfilteredBrake","mUnfilteredSteering","mLapInvalidated","mCurrentSector","mTrackName","mTrackLimitsSteps"]
TW = ["mPressure","mTemperature","mWear","mFlat","mDetached","mTireCarcassTemperature","mCompoundIndex","mOptimalTemp"]

L = S.LMUData
layout = {
  "size": C.sizeof(L),
  "scoringInfo": L.scoring.offset + S.ScoringData.scoringInfo.offset,
  "vehScoring": L.scoring.offset + S.ScoringData.vehScoringInfo.offset,
  "vehScoringSize": C.sizeof(S.VehicleScoring),
  "scoringStreamSize": L.scoring.offset + S.ScoringData.scoringStreamSize.offset,
  "scoringStream": L.scoring.offset + S.ScoringData.scoringStream.offset,
  "scoringStreamMax": S.ScoringData.scoringStream.size,
  "telemetry": L.telemetry.offset,
  "activeVehicles": L.telemetry.offset + S.TelemetryData.activeVehicles.offset,
  "playerVehicleIdx": L.telemetry.offset + S.TelemetryData.playerVehicleIdx.offset,
  "playerHasVehicle": L.telemetry.offset + S.TelemetryData.playerHasVehicle.offset,
  "telemInfo": L.telemetry.offset + S.TelemetryData.telemInfo.offset,
  "telemInfoSize": C.sizeof(S.TelemInfo),
  "wheelSize": C.sizeof(S.TelemWheel),
  "maxVehicles": S.MAX_VEHICLES,
  "appWindowed": L.generic.offset + S.Generic.appInfo.offset + S.ApplicationState.mWindowed.offset,
  "gameVersion": L.generic.offset + S.Generic.gameVersion.offset,
  "SI": fields(S.ScoringInfo, SI), "VS": fields(S.VehicleScoring, VS),
  "TI": fields(S.TelemInfo, TI), "TW": fields(S.TelemWheel, TW),
}
p = Path(__file__).resolve().parents[1] / "src/main/lmu/layout.json"
p.write_text(json.dumps(layout, indent=1))
print("ok", layout["size"], p)
