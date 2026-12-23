#!/usr/bin/env python3
"""
Searches for a movie on YouTube using yt-dlp, lets the user choose from the
top results, and then downloads the selected video.
"""
import sys
from pathlib import Path

try:
    import yt_dlp
except ImportError:
    print("Error: 'yt-dlp' library not found.", file=sys.stderr)
    print("Please install it by running: pip install yt-dlp", file=sys.stderr)
    sys.exit(1)


def search_videos(query, num_results=5):
    """Searches for videos and returns a list of results."""
    search_engines = {
        "Yandex": "yasearch",
        "DuckDuckGo": "ddgsearch",
    }

    for engine_name, search_prefix in search_engines.items():
        print(f"\nSearching for '{query}' using {engine_name}...")
        # The search query must be in the format 'prefix<num>:<query>'
        search_string = f"{search_prefix}{num_results}:{query}"

        ydl_opts = {
            'quiet': True,
            'extract_flat': 'in_playlist',  # Don't download, just get info
            'socket_timeout': 15,  # seconds
            'retries': 2,
        }
        try:
            print(f"  -> Executing search...")
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                result = ydl.extract_info(search_string, download=False)
                if result and 'entries' in result and result['entries']:
                    print(f"Found {len(result['entries'])} results on {engine_name}.")
                    return result['entries']
                else:
                    print("No results found on this engine.")
        except yt_dlp.utils.DownloadError as e:
            print(f"An error occurred with {engine_name} search: {e}", file=sys.stderr)
        except Exception as e:
            print(f"An unexpected error occurred during search: {e}", file=sys.stderr)

    print("\nExhausted all search engines. No results found anywhere.")
    return []


def choose_video(results):
    """Displays a list of videos and prompts the user to choose one."""
    if not results:
        print("No results found.")
        return None

    print("\nPlease choose a video to download:")
    for i, item in enumerate(results):
        title = item.get('title', 'No title')
        duration = item.get('duration')
        extractor = item.get('extractor_key', 'Unknown')
        duration_str = f"({duration // 60}:{duration % 60:02d})" if duration else ""
        print(f"  {i + 1}: {title} {duration_str} [Source: {extractor}]")

    print("  0: Cancel")

    while True:
        try:
            choice = int(input("Enter your choice (number): "))
            if 0 <= choice <= len(results):
                if choice == 0:
                    return None
                return results[choice - 1]['url']
            else:
                print("Invalid choice. Please try again.")
        except ValueError:
            print("Invalid input. Please enter a number.")


def download_video(url, output_dir="."):
    """Downloads a video from a URL to a specified directory."""
    output_path = Path(output_dir)
    output_path.mkdir(parents=True, exist_ok=True)

    ydl_opts = {
        'outtmpl': str(output_path / '%(title)s [%(id)s].%(ext)s'),
        'format': 'bestvideo+bestaudio/best',
        'merge_output_format': 'mp4',
    }

    print(f"\nDownloading video from: {url}")
    print(f"Saving to: {output_path.resolve()}")

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
        print("\nDownload finished successfully!")
    except Exception as e:
        print(f"\nAn error occurred during download: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    # Search query for the movie. "ganzer film" means "full movie" in German.
    search_query = "Rhea M Es begann ohne Warnung ganzer film"
    
    # Alternative query for the original English title
    # search_query = "Maximum Overdrive 1986 full movie"

    output_directory = "mark13/downloads"

    search_results = search_videos(search_query)
    chosen_url = choose_video(search_results)

    if chosen_url:
        download_video(chosen_url, output_directory)
    else:
        print("Download cancelled.")