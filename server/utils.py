import math
import os
import fastf1
import pickle
import numpy as np

# ---------------------------------------------------------
# Cache
# ---------------------------------------------------------

os.makedirs(".fastf1_cache", exist_ok=True)
fastf1.Cache.enable_cache(".fastf1_cache")

DATA_DIR = "telemetry"
os.makedirs(DATA_DIR, exist_ok=True)

def build_pickle_filename(year: int, round_number: int) -> str:
    return os.path.join(DATA_DIR, f"{year}_round_{round_number}_race_telemetry.pkl")

def load_pickle(path: str):
    with open(path, "rb") as f:
        return pickle.load(f)
    
# ---------------------------------------------------------
# Session Loader
# ---------------------------------------------------------
    
def load_race_session(year: int, round_number: int, session_type: str = "R"):
    session = fastf1.get_session(year, round_number, session_type)
    session.load(telemetry=True, weather=True)
    return session

# ---------------------------------------------------------
# Tyre Compounds Mapping
# ---------------------------------------------------------

tyre_compounds_ints = {
  "SOFT": 0,
  "MEDIUM": 1,
  "HARD": 2,
  "INTERMEDIATE": 3,
  "WET": 4,
}

def get_tyre_compound_int(compound_str):
  return int(tyre_compounds_ints.get(compound_str.upper(), -1))


# ---------------------------------------------------------
# Track Construction
# ---------------------------------------------------------
def build_track_from_lap(example_lap, track_width=200):
    plot_x_ref = example_lap["X"]
    plot_y_ref = example_lap["Y"]

    # compute tangents
    dx = np.gradient(plot_x_ref)
    dy = np.gradient(plot_y_ref)

    norm = np.sqrt(dx**2 + dy**2)
    norm[norm == 0] = 1.0
    dx /= norm
    dy /= norm

    nx = -dy
    ny = dx

    x_outer = plot_x_ref + nx * (track_width / 2)
    y_outer = plot_y_ref + ny * (track_width / 2)
    x_inner = plot_x_ref - nx * (track_width / 2)
    y_inner = plot_y_ref - ny * (track_width / 2)

    # world bounds
    x_min = min(plot_x_ref.min(), x_inner.min(), x_outer.min())
    x_max = max(plot_x_ref.max(), x_inner.max(), x_outer.max())
    y_min = min(plot_y_ref.min(), y_inner.min(), y_outer.min())
    y_max = max(plot_y_ref.max(), y_inner.max(), y_outer.max())

    return {
        "plot_x_ref": plot_x_ref,
        "plot_y_ref": plot_y_ref,
        "x_inner": x_inner,
        "y_inner": y_inner,
        "x_outer": x_outer,
        "y_outer": y_outer,
        "x_min": x_min,
        "x_max": x_max,
        "y_min": y_min,
        "y_max": y_max,
    }

def sanitize_float(f):
    if f is None or math.isnan(f) or math.isinf(f):
        return None
    return float(f)