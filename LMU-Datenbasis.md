# LMU-Datenbasis – was Pitwall Spotter lesen kann und darf

Stand 20.12.2026. Ergänzt `LMU-Daten.txt` (dort steht die Feldliste, die schon bekannt ist). Hier steht nur Neues und Abweichendes.
LMU lief bei der Recherche nicht (`127.0.0.1:6397` hat nicht geantwortet). Darum wurde nichts live geprüft. Alle REST-Angaben stammen aus Community-Code.

**Belegt:** offizieller SDK-Header, den LMU mitliefert (`Support/SharedMemoryInterface/*.hpp`), oder offener Code von mindestens einem Community-Tool.
**Unbestätigt:** eine Vermutung oder Beobachtung, die nur aus einer einzigen Einzelaufnahme stammt.

---

## 1. Kurzfazit

- **Shared Memory** enthält genau vier Blöcke: Generic, Paths, Scoring (plus Ergebnis-Textstrom), Telemetry. Rules, Pit-Menü, MultiSessionRules und Wettervorhersage gibt es dort **nicht**. Die stehen nur in der Plugin-DLL-API.
- **Größter Fund: der Ergebnis-Textstrom im Shared Memory** (`scoring.scoringStream`, 64 KB). LMU schreibt dort laufend XML-Zeilen hinein: `<Penalty …>` mit Art der Strafe (Stop/Go, Drive Thru, Time, Disqualify), Sekunden und Grund. Außerdem `<TrackLimits …>` mit `CurrentPoints` und `WarningPoints` und `<Incident …>` (Kontakte). Das gilt **für alle Autos**. Damit sind Strafart und Cut-Punkte fremder Autos lösbar.
- **„Cuts X von Y“ fürs eigene Auto:** X = `mTrackLimitsSteps / mTrackLimitsStepsPerPoint`, Y = `mTrackLimitsStepsPerPenalty / mTrackLimitsStepsPerPoint`. TinyPedal rechnet genau so.
- **REST:** Die lokale Schnittstelle hat etwa 179 Adressen, davon sehr viele lesbare GET-Adressen. Für uns neu und nützlich:
  - `/rest/watch/standings/history`: Rundenhistorie **aller Autos**
  - `/rest/strategy/usage`: Stint-, Pit- und VE-Verlauf pro Fahrer
  - `/rest/sessions/weather`: Wettervorhersage
  - `/rest/sessions`: Regeln, darunter erlaubte Cuts und Strafregeln
  - `/rest/garage/UIScreen/RepairAndRefuel`, `/rest/garage/getVehicleCondition`, `/rest/strategy/pitstop-estimate`: Pit-Menü, Verschleiß, Schaden, Standzeit (eigenes Auto)
  - `/rest/watch/focus`: welches Auto der Zuschauer gerade anschaut
- **Rechtlich:** Lokal lesen (Shared Memory, 127.0.0.1) fällt nicht unter das RaceControl-Verbot. Die REST-Schnittstelle ist aber **inoffiziell**: „LMU does not have a public API“ (Studio 397). Sie kann sich also ohne Ankündigung ändern.

---

## 2. Shared Memory „LMU_Data“ (offizieller Header)

Quelle: `D:\SteamLibrary\steamapps\common\Le Mans Ultimate\Support\SharedMemoryInterface\SharedMemoryInterface.hpp` und `InternalsPlugin.hpp`. Die Header liefert LMU selbst als SDK-Doku mit. Gelesen, nichts entpackt.

### 2.1 Aufbau

| Block | Inhalt | Für wen |
|---|---|---|
| `generic` | Ereignis-Queue (`SME_ENTER` … `SME_UPDATE_SCORING/TELEMETRY`), `gameVersion`, `FFBTorque`, `appInfo` (Fenster) | eigener PC |
| `paths` | `userData`, `customVariables`, **`stewardResults`** (Pfad zur aktuellen Ergebnis-Datei), `playerProfile`, `pluginsFolder` | eigener PC |
| `scoring.scoringInfo` | Sitzung, Wetter, Track-Limits-Regel (siehe `LMU-Daten.txt`) | alle |
| `scoring.vehScoringInfo[104]` | Wertung je Auto | alle Autos |
| `scoring.scoringStream[65536]` + `scoringStreamSize` | **Ergebnis-Textstrom (XML-Zeilen)**, neu | alle Autos (siehe 2.3) |
| `telemetry.activeVehicles / playerVehicleIdx / playerHasVehicle / telemInfo[104]` | Telemetrie je Auto | voll nur eigenes Auto |

Synchronisation: Events `LMU_Data_HoldEvent` und `LMU_Data_DataEvent`, Lock `LMU_SharedMemoryLockData` und `LMU_SharedMemoryLockEvent`. Die müssen nur gelesen werden. Voraussetzung im Spiel: Einstellung „Enable Plugins“ an (laut TinyPedal-Readme).

### 2.2 Felder, die in `layout.json` noch fehlen und für Features wichtig sind

| Feld | Block | Format/Einheit | Für wen | Beleg |
|---|---|---|---|---|
| `mTrackLimitsStepsPerPenalty`, `mTrackLimitsStepsPerPoint` | ScoringInfo | uint8 | Regel, alle | Header |
| `mTrackLimitsSteps` | TelemInfo | uint8, „TrackLimitPoints × StepsPerPoint“ | eigenes Auto belegt; fremde Autos unbestätigt (NeoPedal-Test deutet an, dass es gefüllt, aber träge ist) | Header, TinyPedal `lmu_reader.py` |
| `mLapInvalidated` | TelemInfo | bool | eigenes Auto | Header |
| `mCountLapFlag` | VehScoring | 0 zählt nicht, 1 nur Runde, 2 Runde und Zeit | alle Autos | Header |
| `mNumPenalties` | VehScoring | Anzahl offener Strafen, ohne Art | alle Autos | Header |
| `mDarkCloud`, `mRaining` (0–1), `mAmbientTemp`, `mTrackTemp` (**°C**), `mWind` (Vektor, m/s), `mMin/Max/AvgPathWetness` (0–1), `mCloudCoverage`, `mTrackGripLevel`, `mTimeOfDay` | ScoringInfo | siehe Spalte | alle | Header |
| `mVirtualEnergy` (0–1), `mSoC`, `mRegen` (kW), `mBatteryChargeFraction` | TelemInfo | | eigenes Auto | Header |
| `mTimeGapCarAhead/Behind`, `mTimeGapPlaceAhead/Behind` | TelemInfo | Sekunden | eigenes Auto | Header |
| `mScheduledStops` | TelemInfo | Anzahl | eigenes Auto | Header |
| `mDentSeverity[8]`, `mDetached`, `mLastImpactET/Magnitude` | TelemInfo | | Dellen auch für fremde Autos (siehe `LMU-Daten.txt`) | Header |
| Reifen je Rad: `mWear` (0–1), `mTemperature[3]` (K), `mPressure` (kPa), `mBrakeTemp`, `mCompoundIndex/Type` | TelemWheel | | eigenes Auto | Header |
| `mVehicleModel`, `mVehicleClass`, `mVehicleChampionship` | TelemInfo | Text / Enum | alle | Header |

**Nicht im Shared Memory** (nur in der Plugin-DLL-API von `InternalsPlugin.hpp`, die das Spiel in eine eigene DLL hineinreicht):
- `PitMenuV01`
- `TrackRulesV01` (Safety-Car-Reihenfolge, FCY-Strafen)
- `MultiSessionRulesV01`
- `WeatherControlInfoV01`
- `MessageInfoV01`

Eine eigene Plugin-DLL brauchen wir dafür nicht. Die REST-Schnittstelle deckt Pit-Menü und Wetter ab.

### 2.3 Ergebnis-Textstrom (`scoringStream`): Zeilenformate aus Community-Code

| Zeile | Inhalt | Beispiel (gekürzt) |
|---|---|---|
| `<Penalty Driver ID Penalty Time Laps Reason et>` | neue Strafe: Art `Stop/Go`, `Drive Thru`, `Time`, `Disqualify`, dazu Sekunden und Grund | `Penalty="Stop/Go" Time="10" Reason="Speeding In Pitlane"` |
| `<Penalty et>… served …` | Strafe abgesessen, Rest-Liste im Text | `served 1st Stop/Go penalty, result: penalties=1` |
| `<TrackLimits Driver ID Lap WarningPoints CurrentPoints Resolution et>` | Cut-Punkte je Auto, `WarningPoints` ist die Warnschwelle | `WarningPoints="2.75" CurrentPoints="…"` |
| `<Incident et>… with another vehicle / immovable …` | Kontakt (je Kollision zweimal, aus Sicht jedes Autos) | |
| sonstige Score-Zeilen | Routine-Wertung | |

Hinweise:
- Der Strom ist ein **gleitendes Fenster** und keine Historie. Man muss live mitlesen und doppelte Zeilen entfernen (`<TrackLimits>` kommt live zweimal).
- Die Zeilen sind **per Fahrername** zugeordnet. Bei einem Fahrerwechsel muss man das auf das Auto (`ID` = Slot) abbilden.
- Belege: TinyPedal `lmu_sharedmemory.py` (nutzt den Strom), NeoPedal `tests/test_penalties.py` (Zeilenformate), lmu-steward `live-capture-spike/main.cpp` (Doppelungen).
- Ob der Strom auch auf einem reinen **Zuschauer-PC** gefüllt wird: **unbestätigt**. TinyPedal und NeoPedal nutzen ihn für fremde Autos auf dem Fahrer-PC.
- `paths.stewardResults` zeigt auf die Ergebnis-XML im UserData-Ordner. Sie ist lokal und wird vom Spiel geschrieben, enthält Runden aller Fahrer, Strafen und Track-Limits. Laut lmu-steward steht dort jede `<TrackLimits>`-Zeile einmal. Ob die Datei während der Sitzung fortlaufend aktualisiert wird: **unbestätigt**.

---

## 3. Lokale REST-Adressen (`http://127.0.0.1:6397`), nur GET

Hauptquelle ist `snipem/go-lmu-api`. Der Client wurde aus LMUs eigenem `/swagger-schema.json` erzeugt (179 Adressen). Die Antwortstrukturen hat das Tool aus einem einzelnen GET abgeleitet, also aus einer Einzelaufnahme. Bestätigt werden sie durch TinyPedal `adapter/lmu_restapi.py` und irDashies `src/app/lmu/rest/tasks.ts`.

| GET-Adresse | Wichtige Felder | Für wen | Beleg |
|---|---|---|---|
| `/rest/watch/sessionInfo` *(nutzen wir)* | trackName, session, ambientTemp, trackTemp, raining, darkCloud, Wetness min/avg/max, windSpeed, sectorFlag[], yellowFlagState, raceCompletion, timeRemainingInGamePhase, numberOfPlayers, serverName | alle | go-lmu-api |
| `/rest/watch/standings` *(nutzen wir)* | siehe `LMU-Daten.txt` (penalties nur als Anzahl, veFraction, fuelFraction, pitState, countLapFlag, steamID …) | alle Autos | go-lmu-api, irDashies |
| **`/rest/watch/standings/history`** | Map pro Auto mit Liste je Runde: lapTime, sectorTime1/2, position, totalLaps, pitting, finishStatus, driverName, carClass, slotID | **alle Autos**. Ob es im Online-Rennen und beim Zuschauer gefüllt ist: unbestätigt | go-lmu-api (Einzelaufnahme) |
| **`/rest/strategy/usage`** | Map Fahrername → Liste {lap, stint, pit (bool), ve} | in der Aufnahme alle Fahrer (Offline-Rennen mit KI); online **unbestätigt** | go-lmu-api (Einzelaufnahme) |
| `/rest/strategy/overall` | Struktur unbekannt (rohes JSON) | unbestätigt | go-lmu-api |
| `/rest/strategy/pitstop-estimate` | total (s), damage (Reparatur, s) | eigenes Auto | TinyPedal, irDashies |
| `/rest/garage/UIScreen/RepairAndRefuel` | fuelInfo (currentFuel/maxFuel, currentVirtualEnergy/maxVirtualEnergy, Batterie), pitMenu[], pitRecommendations (Reifen, fuel, virtualEnergy), pitStopLength.timeInSeconds, pitStopTimes, wearables (body.aero, detachableParts[], brakes[], suspension[], tires[]), weatherForecast, teamInfo | eigenes Auto (Fahrer-PC) | TinyPedal, irDashies |
| `/rest/garage/UIScreen/TireManagement` | tireInventory (newTires, maxAvailableTires), wheelInfo, expectedUsage, optimalCompoundConditions, weatherForecast | eigenes Auto | go-lmu-api, irDashies |
| `/rest/garage/getVehicleCondition` | brakeCondition[], tireCondition[], suspensionDamage[], vehicleDamage, fuel, fuelCapacity | eigenes Auto | go-lmu-api |
| `/rest/garage/tireinfo`, `/rest/garage/brakeinfo`, `/rest/garage/summary` | Reifen- und Bremsdaten der Garage | eigenes Auto | go-lmu-api |
| `/rest/garage/getPlayerGarageData`, `/rest/garage/UIScreen/CarSetupOverview` | Setup-Werte (z. B. VM_STEER_LOCK, Kraftstoff-Verhältnis) | eigenes Auto | TinyPedal, irDashies |
| **`/rest/sessions/weather`** | PRACTICE, QUALIFY, RACE mit Knoten START, NODE_25, NODE_50, NODE_75, FINISH. Pro Knoten: WNV_SKY, WNV_RAIN_CHANCE, WNV_TEMPERATURE, WNV_HUMIDITY, WNV_WINDSPEED, WNV_WINDDIRECTION, WNV_STARTTIME, WNV_DURATION | Sitzung | TinyPedal, irDashies |
| **`/rest/sessions`** | SESSSET_*: u. a. **`SESSSET_cuts_allowed`**, **`SESSSET_cut_rules`**, race_timescale, private_qual (je currentValue/stringValue) | Sitzung. Ob online die Server-Werte kommen statt der lokalen Einstellungen: unbestätigt | TinyPedal, go-lmu-api |
| `/rest/sessions/GetGameState` | gamePhase, PitState, MultiStintState, teamVehicleState, inControlOfVehicle, inMonitor, isReplayActive, raceFinished, timeOfDay, closeestWeatherNode | eigener Client | go-lmu-api, irDashies |
| `/rest/multiplayer/teams` | Teams, Fahrer, Nationalität (nur online) | alle | irDashies |
| `/rest/watch/focus` | Slot des Autos, auf das die Zuschauerkamera zeigt | **nur in der Zuschauer-Ansicht** | irDashies |
| `/rest/watch/trackmap` | Liste von Streckenpunkten {type, x, y, z} | Sitzung | go-lmu-api, irDashies |
| `/rest/sessions/opponents`, `/rest/race/track`, `/rest/hud`, `/rest/chat/` | Gegnerliste, Streckenliste, HUD-Status, Chat | – | go-lmu-api |

**Nicht anfassen:**
- POST- und PUT-Adressen und alle Adressen, die etwas auslösen (`/rest/garage/PitMenu/receivePitMenu`, `/rest/watch/focus/{id}`, `/rest/sessions/*/…`, `/rest/chat` POST).
- `/rest/profile/getAuthSessionTicket`, `/rest/cancelSteamAuth`, `/rest/sessions/raceControlVerification`. Die liefern Steam- und Online-Tickets. Genau so etwas meint das Verbot vom 04.11.2026.

---

## 4. Fahrer-PC vs. Spotter-PC (Zuschauer im selben Server)

| Daten | Fahrer-PC | Spotter-PC | Anmerkung |
|---|---|---|---|
| Wertung, Abstände, Runden, Sektoren, Pit-Status, VE- und Tank-Anteil aller Autos (VehScoring, `/watch/standings`) | ja | ja | belegt (eigene App) |
| Rundenhistorie aller Autos (`/watch/standings/history`) | ja (Einzelaufnahme) | unbestätigt | live prüfen |
| Strafen mit Art und Cut-Punkte aller Autos (`scoringStream`) | ja | unbestätigt | live prüfen |
| Anzahl Strafen aller Autos (`mNumPenalties`, `penalties`) | ja | ja | belegt |
| Cut-Punkte eigenes Auto (`mTrackLimitsSteps`) | ja | nein (kein eigenes Auto) | über den Pitwall-Live-Kanal schicken |
| Reifen, Bremsen, Liter, Pit-Menü, Schaden, Standzeit (Telemetrie und `/garage/*`) | ja | nein | über den Pitwall-Live-Kanal schicken |
| Wetter jetzt und Vorhersage (`sessionInfo`, `/sessions/weather`) | ja | wahrscheinlich ja, unbestätigt | |
| Kamera-Fokus (`/watch/focus`) | – | ja | nur in der Zuschauer-Ansicht |
| Telemetrie fremder Autos | nur Position, Geschwindigkeit, Dellen, teils Mischung | ebenso | sonst Ersatzwerte |

---

## 5. Was es nicht gibt

- **Liter, Reifenverschleiß, Reifentemperatur, Bremsen und Pit-Menü fremder Autos.** Nur grobe Anteile: `fuelFraction` und `veFraction`.
- **Vollständige Rundenhistorie im Shared Memory.** Dort stehen pro Auto nur letzte und beste Runde und Sektoren. Historie gibt es nur über `/watch/standings/history` (unbestätigt online) oder durch eigenes Mitschreiben im Speicher.
- **Art der Strafe im Scoring-Feld.** `mNumPenalties` ist nur eine Zahl. Die Art steht nur im `scoringStream`.
- **Erlaubte Cuts als fertige Zahl im Shared Memory.** Man rechnet sie aus StepsPerPenalty / StepsPerPoint. REST liefert sie als Einstellung `SESSSET_cuts_allowed`.
- **Wettervorhersage im Shared Memory.** Nur über REST.
- **Offizielle, dokumentierte REST-API.** Felder können sich mit jedem Update ändern.
- **Safety-Car-Reihenfolge (`TrackRulesV01`).** Nur per Plugin-DLL, nicht über Shared Memory oder REST (laut den genannten Quellen).

---

## 6. Rechtliches (je Quelle ein Satz)

| Quelle | Einordnung | Beleg |
|---|---|---|
| Shared Memory „LMU_Data“ | Offizielle, von LMU mitgelieferte und dokumentierte Plugin-Schnittstelle. Lesen ist ausdrücklich vorgesehen. Unbedenklich. | `Support/SharedMemoryInterface/*.hpp` (Lizenzkopf Studio 397) |
| `scoringStream` / Ergebnis-XML | Teil derselben offiziellen Struktur, bzw. eine lokale Datei, die das Spiel selbst schreibt. Lesen ist unbedenklich. Daten anderer nur live anzeigen, nicht speichern oder hochladen. | wie oben |
| Lokale REST-Schnittstelle 127.0.0.1:6397 (GET) | Wird nicht vom RaceControl-Verbot erfasst: kein Online-Dienst, kein Steam-Token. Sie ist aber inoffiziell und nicht unterstützt („LMU does not have a public API“). Daher nur sparsam lesen und mit Ausfällen rechnen. | https://lemansultimate.com/community-update-november-2026/ |
| `/swagger/index.html`, `/swagger-schema.json` | LMU liefert diese Übersicht selbst aus. Sie anzusehen ist kein Reverse Engineering (kein Entpacken, kein Dekompilieren). | EULA 2.1.4: https://store.steampowered.com/eula/2399420_eula_0 |
| Online-Dienst RaceControl (SR/DR, Ergebnis-Historie per Steam-Login/Token) | Verboten: gegen EULA und Datenschutz, mit Rate-Limit und IP-Sperre. | https://lemansultimate.com/community-update-november-2026/ |
| Spieldateien (`Bin/UI.zip`, Programmcode) | Entpacken oder Durchsuchen verstößt gegen das Reverse-Engineering-Verbot. Nicht tun. | EULA 2.1.4 |

Hinweis: Auf der offiziellen Seite vom November 2026 werden lokale Daten, Overlays und Broadcast-Tools **gar nicht erwähnt**. Dass sie „nicht betroffen“ sind, folgt aus dem Wortlaut (es geht nur um Steam-Login/Token und RaceControl). Traxion hat laut Artikel vom 05.11.2026 bei Motorsport Games nachgefragt: Zusatzprogramme wie Karrieremodi oder Broadcast-Tools sind nicht betroffen (gelesen am 23.12.2026: https://traxion.gg/le-mans-ultimate-cracks-down-on-third-party-stat-tracking-tools-following-legal-and-stability-concerns/). Telemetrie-Apps nennt keine Quelle wörtlich. EULA 2.1.3: keine kommerzielle Nutzung, die App also kostenlos lassen oder vorher fragen.

---

## 7. Offene Punkte (nur mit laufendem LMU prüfbar)

1. `http://localhost:6397/swagger-schema.json` einmal abrufen und als Referenz ablegen. Damit sind alle GET-Adressen und Schemas aus erster Hand bekannt.
2. Online-Rennen als **Fahrer** und als **Zuschauer** prüfen:
   - Ist `/rest/watch/standings/history` gefüllt?
   - Ist `/rest/strategy/usage` gefüllt, und für welche Fahrer?
   - Kommen im `scoringStream` `<Penalty>`- und `<TrackLimits>`-Zeilen an?
3. Ist `mTrackLimitsSteps` für fremde Autos gefüllt, und wie aktuell ist es im Vergleich zu `<TrackLimits CurrentPoints>`?
4. Liefert `/rest/sessions` online die Server-Regeln (`SESSSET_cuts_allowed`) oder nur lokale Einstellungen? Und stimmt das mit StepsPerPenalty / StepsPerPoint überein?
5. Was steht in `/rest/strategy/overall`? Gibt es dort Stopps oder Strafstopps je Auto?
6. Wird die Ergebnis-XML (`paths.stewardResults`) während der Sitzung fortlaufend geschrieben?
7. Abfragetakt: Wie oft verträgt LMU die schweren Antworten (`/watch/standings`, `history`)? irDashies fragt `standings` nur alle 10 s ab.

---

## 8. Quellen

- LMU SDK-Header (lokal, offiziell): `D:\SteamLibrary\steamapps\common\Le Mans Ultimate\Support\SharedMemoryInterface\` (`SharedMemoryInterface.hpp`, `InternalsPlugin.hpp`)
- LMU Community-Update Nov. 2026: https://lemansultimate.com/community-update-november-2026/
- EULA LMU: https://store.steampowered.com/eula/2399420_eula_0
- go-lmu-api (aus Swagger erzeugt): https://github.com/snipem/go-lmu-api (`lib/client.go`, `lib/models.go`)
- TinyPedal: https://github.com/TinyPedal/TinyPedal (`tinypedal/adapter/lmu_restapi.py`, `lmu_sharedmemory.py`, `lmu_reader.py`)
- NeoPedal: https://github.com/Keenny38/NeoPedal (`tests/test_penalties.py`, `neopedal/adapter/lmu_connector.py`)
- irDashies LMU-REST: https://github.com/tariknz/irdashies (`src/app/lmu/rest/tasks.ts`)
- lmu-steward: https://github.com/misirlu13/lmu-steward (`tools/live-capture-spike/main.cpp`)
- HyperTrace (Cuts-Spalte, Strafart, ohne RaceControl): https://github.com/PoKPoK68/hypertrace/releases
- Traxion-Bericht (Sekundärquelle, 403): https://traxion.gg/le-mans-ultimate-cracks-down-on-third-party-stat-tracking-tools-following-legal-and-stability-concerns/
