#!/usr/bin/env python3
"""
A simple diagnostic script to check the Python environment and yt-dlp import.
"""
import sys
import time

print("--- Environment & Import Check ---")
print(f"Python version: {sys.version.split()[0]}")
print(f"Python executable: {sys.executable}")

print("\nStep 1: Attempting to import 'yt_dlp'...")
time.sleep(1) # Give a moment to see the message

try:
    import yt_dlp
    print("SUCCESS: 'yt_dlp' imported correctly.")
    print(f"yt-dlp version: {yt_dlp.version.__version__}")
    print("\nEnvironment seems OK. The problem is likely elsewhere.")
except Exception as e:
    print(f"\nERROR: Failed to import 'yt_dlp'.", file=sys.stderr)
    print(f"The error was: {e}", file=sys.stderr)
    print("\nPlease try reinstalling the library with:", file=sys.stderr)
    print("pip uninstall yt-dlp -y && pip install --no-cache-dir yt-dlp", file=sys.stderr)