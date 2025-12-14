# Client Setup

To set up the client, navigate to the `client` directory and install the necessary dependencies using npm:

```cd client
npm install
```

# Server Setup

To set up the server, navigate to the `server` directory and install the required packages using pip:

```cd server
pip install -r requirements.txt
```

# Running the Application

To run the application, start the server first by navigating to the `server` directory and executing:

```cd server
uvicorn main:app --host 0.0.0.0 --port 8000
```

Then, in a separate terminal, navigate to the `client` directory and start the client with:

```cd client
npm run dev
```

# Accessing the Application

Once both the server and client are running, you can access the application by opening your web browser and navigating to `http://localhost:5173`.

# Controls

-   The round selector takes values from 1 to 24, corresponding to the rounds in the 2025 F1 season.
-   Spacebar: Play
-   Up Arrow: Increase Speed
-   Down Arrow: Decrease Speed
-   R: Reset Race
-   P: Reset Playback Speed
