/**
 * Toyota/Lexus readings beyond standard OBD-II.
 *
 * Adapted from the OBDb "Lexus-IS" signal set (https://github.com/OBDb/Lexus-IS),
 * licensed CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
 * This file is therefore also CC BY-SA 4.0, unlike the rest of the project.
 * Changes: a subset was selected, names shortened, bit offsets rewritten as
 * byte formulas, fuel converted from gallons to litres.
 *
 * OBDb asks anyone shipping a product with this data to email
 * obdb@clutch.engineering before launch.
 *
 * Most definitions were confirmed by OBDb on 2009+ or 2014+ cars, not on
 * a 2008 IS 300. The app marks every one of them "unconfirmed".
 */
export type ObdbRow = [
  tx: string, rx: string, sub: string, request: string,
  short: string, name: string, unit: string, formula: string, min: number, max: number,
];

export const OBDB_LEXUS_IS: ObdbRow[] = [
  ['7C4', '7CC', '', '2121', 'CABIN', 'Cabin temperature', '°C', 'A*63.75/255-6.5', -6.5, 57.25],
  ['7C4', '7CC', '', '2122', 'OUTSIDE', 'Outside temperature', '°C', 'A*89.25/255-23.3', -23.3, 65.95],
  ['7C4', '7CC', '', '2124', 'SUN', 'Sun sensor (raw)', '', 'A', 0, 255],
  ['7C4', '7CC', '', '213C', 'FAN', 'Cabin fan level', '', 'A', 0, 255],
  ['7C4', '7CC', '', '213D', 'OUTADJ', 'Outside temperature (climate, filtered)', '°C', 'A*81.6/255-30.8', -30.8, 50.8],
  ['7C4', '7CC', '', '214B', 'EVAPT', 'A/C evaporator temperature', '°C', 'A*89.25/255-29.7', -29.7, 59.55],
  ['7C4', '7CC', '', '2153', 'ACP', 'A/C refrigerant pressure', 'kPa', 'A*375105/25500-456.68', -456.68, 3294],
  ['7E0', '7E8', '', '2101', 'VLOAD', 'Vehicle load', '%', '(B*256+C)*100/255', 0, 25700],
  ['7E0', '7E8', '', '2101', 'MAF2', 'Air flow (Toyota data)', 'g/s', '(D*256+E)/100', 0, 655],
  ['7E0', '7E8', '', '2101', 'MAP2', 'Intake manifold pressure', 'kPa', 'F', 0, 255],
  ['7E0', '7E8', '', '2101', 'ATM', 'Outside air pressure', 'kPa', 'H', 0, 255],
  ['7E0', '7E8', '', '2101', 'TMD', 'Throttle motor duty', '%', 'T*100/255', 0, 100],
  ['7E0', '7E8', '', '2101', 'WARM2', 'Warm-ups since codes cleared', '', 'V', 0, 255],
  ['7E0', '7E8', '', '2101', 'TCLR2', 'Time since codes cleared', 'min', 'X*256+Y', 0, 65535],
  ['7E0', '7E8', '', '2101', 'VECU', 'Voltage at the engine computer', 'V', '(Z*256+AA)/1000', 0, 65.53],
  ['7E0', '7E8', '', '2103', 'PURGE', 'Fuel vapour purge duty', '%', 'F*100/255', 0, 100],
  ['7E0', '7E8', '', '2104', 'AFT', 'Target air/fuel (lambda)', '', '(A*256+B)*1.99/65535', 0, 1.99],
  ['7E0', '7E8', '', '2104', 'AF1', 'Measured air/fuel, bank 1 (lambda)', '', '(C*256+D)*1.99/65535', 0, 1.99],
  ['7E0', '7E8', '', '2104', 'AFV1', 'Air/fuel sensor voltage, bank 1', 'V', '(E*256+F)*7.99/65535', 0, 7.99],
  ['7E0', '7E8', '', '2104', 'O2R1', 'Rear O2 sensor voltage, bank 1', 'V', 'K*5/1000', 0, 1.275],
  ['7E0', '7E8', '', '2105', 'CATT', 'Catalyst temperature, bank 1 rear', '°C', '(E*256+F)/10-40', -40, 6513.5],
  ['7E0', '7E8', '', '2128', 'ODO', 'Odometer (engine computer)', 'km', 'A*65536+B*256+C', 0, 16777215],
  ['7E0', '7E8', '', '2137', 'ECT0', 'Coolant temperature at start', '°C', 'A*531/850-40', -40, 119.3],
  ['7E0', '7E8', '', '2137', 'IAT0', 'Intake temperature at start', '°C', 'B*5/8-40', -40, 119],
  ['7E0', '7E8', '', '2137', 'KNKL', 'Knock correction learned', '°', '(C*256+D)/32-1024', -1024, 1023],
  ['7E0', '7E8', '', '2137', 'KNKF', 'Knock feedback', '°', '(G*256+H)*2048/65535-1024', -1024, 1024],
  ['7E0', '7E8', '', '2142', 'BATA', 'Battery current', 'A', '(A*256+B)*50/13107-125', -125, 124.9],
  ['7E0', '7E8', '', '2142', 'ALT', 'Alternator duty', '%', '(I*256+J)*25/4096', 0, 399.9],
  ['7E0', '7E8', '', '2145', 'MF1', 'Misfires, cylinder 1', '', 'D', 0, 255],
  ['7E0', '7E8', '', '2145', 'MF2', 'Misfires, cylinder 2', '', 'E', 0, 255],
  ['7E0', '7E8', '', '2145', 'MF3', 'Misfires, cylinder 3', '', 'F', 0, 255],
  ['7E0', '7E8', '', '2145', 'MF4', 'Misfires, cylinder 4', '', 'G', 0, 255],
  ['7E0', '7E8', '', '2151', 'VVTT', 'VVT oil temperature', '°C', 'H-40', -40, 215],
  ['7E0', '7E8', '', '2151', 'OIL2', 'Engine oil temperature', '°C', 'J-40', -40, 215],
  ['7E0', '7E8', '', '2182', 'ATF', 'Gearbox oil temperature', '°C', '(A*256+B)/256-40', -40, 215],
  ['7E0', '7E8', '', '2182', 'ATFC', 'Torque converter temperature', '°C', '(C*256+D)/256-40', -40, 215],
  ['7E0', '7E8', '', '2185', 'GEAR', 'Current gear', '', 'A', 0, 20],
  ['7B0', '7B8', '', '2103', 'WFR', 'Wheel speed, front right', 'km/h', 'A*256/200', 0, 326.4],
  ['7B0', '7B8', '', '2103', 'WFL', 'Wheel speed, front left', 'km/h', 'B*256/200', 0, 326.4],
  ['7B0', '7B8', '', '2103', 'WRR', 'Wheel speed, rear right', 'km/h', 'C*256/200', 0, 326.4],
  ['7B0', '7B8', '', '2103', 'WRL', 'Wheel speed, rear left', 'km/h', 'D*256/200', 0, 326.4],
  ['7B0', '7B8', '', '211F', 'STOP', 'Brake pedal switch', '', '{A:7}', 0, 1],
  ['7B0', '7B8', '', '211F', 'PKB', 'Parking brake switch', '', '{A:6}', 0, 1],
  ['7B0', '7B8', '', '213D', 'ABSL', 'ABS warning light', '', '{A:7}', 0, 1],
  ['7B0', '7B8', '', '213D', 'BRKL', 'Brake warning light', '', '{A:6}', 0, 1],
  ['7B0', '7B8', '', '213D', 'SLIPL', 'Slip warning light', '', '{A:5}', 0, 1],
  ['7B0', '7B8', '', '2147', 'LATG', 'Cornering force', 'g', 'SIGNED(A)/50', -2.5, 2.5],
  ['7B0', '7B8', '', '2147', 'LNGG', 'Acceleration / braking force', 'g', 'SIGNED(B)/50', -2.5, 2.5],
  ['7B0', '7B8', '', '2147', 'YAW', 'Yaw rate', '°/s', 'C-128', -128, 127],
  ['7B0', '7B8', '', '2147', 'STEER', 'Steering wheel angle', '°', '(D*256+E)/10-3276.8', -3276, 3276],
  ['7C0', '7C8', '', '2113', 'VMTR', 'Voltage at the dashboard', 'V', 'A/10', 0, 25.5],
  ['7C0', '7C8', '', '2129', 'FUELL', 'Fuel in tank', 'L', 'A/2', 0, 80],
  ['750', '758', '2A', '2116', 'TTFL', 'Tyre temperature, front left', '°C', 'A-40', -20, 150],
  ['750', '758', '2A', '2116', 'TTFR', 'Tyre temperature, front right', '°C', 'B-40', -20, 150],
  ['750', '758', '2A', '2116', 'TTRL', 'Tyre temperature, rear left', '°C', 'C-40', -20, 150],
  ['750', '758', '2A', '2116', 'TTRR', 'Tyre temperature, rear right', '°C', 'D-40', -20, 150],
  ['750', '758', '2A', '2130', 'TPFL', 'Tyre pressure, front left', 'bar', 'A/58-0.5', 0, 3.896],
  ['750', '758', '2A', '2130', 'TPFR', 'Tyre pressure, front right', 'bar', 'B/58-0.5', 0, 3.896],
  ['750', '758', '2A', '2130', 'TPRL', 'Tyre pressure, rear left', 'bar', 'C/58-0.5', 0, 3.896],
  ['750', '758', '2A', '2130', 'TPRR', 'Tyre pressure, rear right', 'bar', 'D/58-0.5', 0, 3.896],
];
