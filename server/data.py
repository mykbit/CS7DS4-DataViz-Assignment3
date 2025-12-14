from collections import defaultdict
import sys
import fastf1
import fastf1.plotting
from multiprocessing import Pool, cpu_count
import numpy as np
import pickle
from datetime import timedelta
from utils import build_pickle_filename, get_tyre_compound_int, build_track_from_lap, sanitize_float

FPS = 25
DT = 1 / FPS

def _process_driver(args):
    driver_no, session, driver_code = args

    laps_driver = session.laps.pick_drivers(driver_no)
    if laps_driver.empty:
        return None

    driver_max_lap = laps_driver.LapNumber.max() if not laps_driver.empty else 0

    t_all = []
    x_all = []
    y_all = []
    race_dist_all = []
    rel_dist_all = []
    lap_numbers = []
    tyre_compounds = []
    speed_all = []
    gear_all = []
    drs_all = []

    total_dist_so_far = 0.0

    for _, lap in laps_driver.iterlaps():
        lap_tel = lap.get_telemetry()
        lap_number = lap.LapNumber
        tyre_compund_as_int = get_tyre_compound_int(lap.Compound)

        if lap_tel.empty:
            continue

        t_lap = lap_tel["SessionTime"].dt.total_seconds().to_numpy()
        x_lap = lap_tel["X"].to_numpy()
        y_lap = lap_tel["Y"].to_numpy()
        d_lap = lap_tel["Distance"].to_numpy()          
        rd_lap = lap_tel["RelativeDistance"].to_numpy()
        speed_kph_lap = lap_tel["Speed"].to_numpy()
        gear_lap = lap_tel["nGear"].to_numpy()
        drs_lap = lap_tel["DRS"].to_numpy()

        race_d_lap = total_dist_so_far + d_lap

        t_all.append(t_lap)
        x_all.append(x_lap)
        y_all.append(y_lap)
        race_dist_all.append(race_d_lap)
        rel_dist_all.append(rd_lap)
        lap_numbers.append(np.full_like(t_lap, lap_number))
        tyre_compounds.append(np.full_like(t_lap, tyre_compund_as_int))
        speed_all.append(speed_kph_lap)
        gear_all.append(gear_lap)
        drs_all.append(drs_lap)

    if not t_all:
        return None

    all_arrays = [t_all, x_all, y_all, race_dist_all, rel_dist_all, 
                  lap_numbers, tyre_compounds, speed_all, gear_all, drs_all]
    
    t_all, x_all, y_all, race_dist_all, rel_dist_all, lap_numbers, \
    tyre_compounds, speed_all, gear_all, drs_all = [np.concatenate(arr) for arr in all_arrays]

    order = np.argsort(t_all)
    all_data = [t_all, x_all, y_all, race_dist_all, rel_dist_all, 
                lap_numbers, tyre_compounds, speed_all, gear_all, drs_all]
    
    t_all, x_all, y_all, race_dist_all, rel_dist_all, lap_numbers, \
    tyre_compounds, speed_all, gear_all, drs_all = [arr[order] for arr in all_data]
    
    return {
        "code": driver_code,
        "data": {
            "t": t_all,
            "x": x_all,
            "y": y_all,
            "dist": race_dist_all,
            "rel_dist": rel_dist_all,                   
            "lap": lap_numbers,
            "tyre": tyre_compounds,
            "speed": speed_all,
            "gear": gear_all,
            "drs": drs_all,
        },
        "t_min": t_all.min(),
        "t_max": t_all.max(),
        "max_lap": driver_max_lap
    }

def load_race_session(year, round_number, session_type='R'):
    session = fastf1.get_session(year, round_number, session_type)
    session.load(telemetry=True, weather=True)
    return session

def get_driver_colors(session):
    color_mapping = fastf1.plotting.get_driver_color_mapping(session)
    
    rgb_colors = {}
    for driver, hex_color in color_mapping.items():
        hex_color = hex_color.lstrip('#')
        rgb = tuple(int(hex_color[i:i+2], 16) for i in (0, 2, 4))
        rgb_colors[driver] = rgb
    return rgb_colors

def get_circuit_rotation(session):
    circuit = session.get_circuit_info()
    return circuit.rotation

def get_race_telemetry(session, year):
    try:
        if "--refresh-data" not in sys.argv:
            with open(build_pickle_filename(year, session.event['RoundNumber']), "rb") as f:
                frames = pickle.load(f)
                return frames
    except FileNotFoundError:
        pass

    drivers = session.drivers

    driver_codes = {
        num: session.get_driver(num)["Abbreviation"]
        for num in drivers
    }

    driver_data = {}

    global_t_min = None
    global_t_max = None
    
    max_lap_number = 0

    # 1. Get all of the drivers telemetry data
    driver_args = [(driver_no, session, driver_codes[driver_no]) for driver_no in drivers]
    
    num_processes = min(cpu_count(), len(drivers))
    
    with Pool(processes=num_processes) as pool:
        results = pool.map(_process_driver, driver_args)
    
    for result in results:
        if result is None:
            continue
        
        code = result["code"]
        driver_data[code] = result["data"]
        
        t_min = result["t_min"]
        t_max = result["t_max"]
        max_lap_number = max(max_lap_number, result["max_lap"])
        
        global_t_min = t_min if global_t_min is None else min(global_t_min, t_min)
        global_t_max = t_max if global_t_max is None else max(global_t_max, t_max)

    if global_t_min is None or global_t_max is None:
        raise ValueError("No valid telemetry data found for any driver")

    # 2. Create a timeline (start from zero)
    timeline = np.arange(global_t_min, global_t_max, DT) - global_t_min

    # 3. Resample each driver's telemetry (x, y, gap) onto the common timeline
    resampled_data = {}

    for code, data in driver_data.items():
        t = data["t"] - global_t_min

        order = np.argsort(t)
        t_sorted = t[order]
        
        arrays_to_resample = [
            data["x"][order],
            data["y"][order],
            data["dist"][order],
            data["rel_dist"][order],
            data["lap"][order],
            data["tyre"][order],
            data["speed"][order],
            data["gear"][order],
            data["drs"][order]
        ]
        
        resampled = [np.interp(timeline, t_sorted, arr) for arr in arrays_to_resample]
        x_resampled, y_resampled, dist_resampled, rel_dist_resampled, lap_resampled, \
        tyre_resampled, speed_resampled, gear_resampled, drs_resampled = resampled
 
        resampled_data[code] = {
            "t": timeline,
            "x": x_resampled,
            "y": y_resampled,
            "dist": dist_resampled,
            "rel_dist": rel_dist_resampled,
            "lap": lap_resampled,
            "tyre": tyre_resampled,
            "speed": speed_resampled,
            "gear": gear_resampled,
            "drs": drs_resampled,
        }

    # 4. Incorporate track status data into the timeline (for safety car, VSC, etc.)
    track_status = session.track_status

    formatted_track_statuses = []

    for status in track_status.to_dict('records'):
        seconds = timedelta.total_seconds(status['Time'])

        start_time = seconds - global_t_min
        end_time = None


        if formatted_track_statuses:
            formatted_track_statuses[-1]['end_time'] = start_time

        formatted_track_statuses.append({
            'status': status['Status'],
            'start_time': start_time,
            'end_time': end_time, 
        })

    # 5. Build the frames
    frames = []
    num_frames = len(timeline)
    
    driver_codes = list(resampled_data.keys())
    driver_arrays = {code: resampled_data[code] for code in driver_codes}

    for i in range(num_frames):
        t = timeline[i]
        snapshot = []
        for code in driver_codes:
            d = driver_arrays[code]
            snapshot.append({
                "code": code,
                "dist": float(d["dist"][i]),
                "x": float(d["x"][i]),
                "y": float(d["y"][i]),
                "lap": int(round(d["lap"][i])),
                "rel_dist": float(d["rel_dist"][i]),
                "tyre": float(d["tyre"][i]),
                "speed": float(d['speed'][i]),
                "gear": int(d['gear'][i]),
                "drs": int(d['drs'][i]),
            })

        if not snapshot:
            continue

        snapshot.sort(key=lambda r: r["dist"], reverse=True)

        leader = snapshot[0]
        leader_lap = leader["lap"]

        frame_data = {}

        for idx, car in enumerate(snapshot):
            code = car["code"]
            position = idx + 1
            frame_data[code] = {
                "x": sanitize_float(car["x"]),
                "y": sanitize_float(car["y"]),
                "dist": sanitize_float(car["dist"]),    
                "lap": int(round(car["lap"])),
                "rel_dist": sanitize_float(car["rel_dist"]),
                "tyre": sanitize_float(car["tyre"]),
                "position": position,
                "speed": sanitize_float(car['speed']),
                "gear": int(car['gear']),
                "drs": int(car['drs']),
            }

        frame_payload = {
            "t": sanitize_float(t),
            "lap": leader_lap,
            "drivers": frame_data,
        }

        frames.append(frame_payload)

    with open(build_pickle_filename(year, session.event['RoundNumber']), "wb") as f:
        pickle.dump({
            "frames": frames,
            "driver_colors": get_driver_colors(session),
            "track_statuses": formatted_track_statuses,
            "total_laps": int(max_lap_number),
        }, f, protocol=pickle.HIGHEST_PROTOCOL)

    track = build_track_from_lap(session.laps.pick_fastest().get_telemetry())

    box_laps = defaultdict(dict)
    for driver in session.drivers:
        first_lap = session.laps.pick_drivers(driver).sort_values("LapNumber").iloc[0]
        box_laps[first_lap["Driver"]][1.0] = first_lap["Compound"]

    for _, lap in session.laps.pick_box_laps('out').iterrows():
        if lap["LapNumber"] > 1:
            box_laps[lap["Driver"]][lap["LapNumber"] - 1] = lap["Compound"]

    box_laps = dict(box_laps)

    return {
        "frames": frames,
        "driver_colors": get_driver_colors(session),
        "driver_pits": box_laps,
        "track_statuses": formatted_track_statuses,
        "track": {
            "name": session.session_info['Meeting']['Name'],
            "reference": list(zip(track["plot_x_ref"].tolist(), track["plot_y_ref"].tolist())),
            "inner": list(zip(track["x_inner"].tolist(), track["y_inner"].tolist())),
            "outer": list(zip(track["x_outer"].tolist(), track["y_outer"].tolist())),
            "bounds": {
                "x_min": float(track["x_min"]),
                "x_max": float(track["x_max"]),
                "y_min": float(track["y_min"]),
                "y_max": float(track["y_max"]),
            }
        },
        "rotation": get_circuit_rotation(session),
        "total_laps": int(max_lap_number),
    }