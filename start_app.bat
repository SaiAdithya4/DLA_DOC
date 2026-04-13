@echo off
title Data Migration Starter
echo Starting the Data Migration App...

:: 1. Start the Python Backend in a new terminal window
echo Starting Backend...
start cmd /k "cd BACKEND && python api.py"

:: 2. Start the Frontend in a new terminal window
echo Starting Frontend...
start cmd /k "cd Frontend && npm start"

echo Both services are starting! You can minimize these terminal windows.
