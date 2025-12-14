import uvicorn
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
import os
import pickle
from data import get_race_telemetry
from utils import build_pickle_filename, load_pickle, load_race_session

# ---------------------------------------------------------
# SETUP
# ---------------------------------------------------------
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------
# API ROUTES
# ---------------------------------------------------------
@app.get("/api/races/{year}/round/{round_number}")
def race_data(year: int, round_number: int, force: bool = False):
    path = build_pickle_filename(year, round_number)

    if not os.path.exists(path) or force:
        session = load_race_session(year, round_number, "R")
        data = get_race_telemetry(session, year)

        with open(path, "wb") as f:
            pickle.dump(data, f, protocol=pickle.HIGHEST_PROTOCOL)
    else:
        data = load_pickle(path)

    return JSONResponse(data)

# ---------------------------------------------------------
# SERVER INIT
# ---------------------------------------------------------

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)