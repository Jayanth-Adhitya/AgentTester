#!/usr/bin/env python3
"""
Browser-Use E2E Test Runner
Runs AI-driven browser tests using Gemini 2.5 Flash + browser-use

Usage:
    python run-e2e-tests.py                    # Run all generated E2E tests
    python run-e2e-tests.py --headed           # Run with visible browser
    python run-e2e-tests.py --file auth.json   # Run specific test file
    python run-e2e-tests.py --task "Click login button"  # Run single task
"""

import asyncio
import argparse
import json
import sys
import os
from pathlib import Path
from datetime import datetime

# Add lib to path
sys.path.insert(0, str(Path(__file__).parent.parent / "lib"))

from dotenv import load_dotenv

# Load environment variables from project root .env
load_dotenv(Path(__file__).parent.parent.parent / ".env")

from browser_agent import BrowserTestAgent


def parse_args():
    parser = argparse.ArgumentParser(
        description="Run AI-driven E2E tests with browser-use"
    )
    parser.add_argument(
        "--headed",
        action="store_true",
        help="Run browser in headed mode (visible)"
    )
    parser.add_argument(
        "--file",
        type=str,
        help="Specific test file to run (e.g., auth.json)"
    )
    parser.add_argument(
        "--task",
        type=str,
        help="Run a single test task"
    )
    parser.add_argument(
        "--url",
        type=str,
        default="http://localhost:5173",
        help="Base URL for tests (default: http://localhost:5173)"
    )
    parser.add_argument(
        "--report",
        type=str,
        help="Output path for JSON report"
    )
    parser.add_argument(
        "--stop-on-failure",
        action="store_true",
        help="Stop test suite on first failure"
    )
    return parser.parse_args()


def inject_credentials(task_text: str) -> str:
    """Replace credential placeholders with actual values from environment."""
    email = os.getenv("TEST_USER_EMAIL", "test@example.com")
    password = os.getenv("TEST_USER_PASSWORD", "TestPass123")

    task_text = task_text.replace("{{TEST_USER_EMAIL}}", email)
    task_text = task_text.replace("{{TEST_USER_PASSWORD}}", password)

    # Also handle older format with hardcoded placeholders
    task_text = task_text.replace("test@example.com", email)
    task_text = task_text.replace("TestPass123", password)

    return task_text


def load_test_files(tests_dir: Path, specific_file: str = None) -> list[dict]:
    """Load test tasks from JSON files in the generated/e2e directory."""
    test_tasks = []

    if specific_file:
        test_file = tests_dir / specific_file
        if test_file.exists():
            with open(test_file) as f:
                tasks = json.load(f)
                for task in tasks:
                    task["source_file"] = specific_file
                    # Inject credentials into task
                    task["task"] = inject_credentials(task["task"])
                test_tasks.extend(tasks)
        else:
            print(f"Error: Test file not found: {test_file}")
            sys.exit(1)
    else:
        # Load all JSON files
        for test_file in sorted(tests_dir.glob("*.json")):
            try:
                with open(test_file) as f:
                    tasks = json.load(f)
                    for task in tasks:
                        task["source_file"] = test_file.name
                        # Inject credentials into task
                        task["task"] = inject_credentials(task["task"])
                    test_tasks.extend(tasks)
            except json.JSONDecodeError as e:
                print(f"Warning: Failed to parse {test_file.name}: {e}")

    return test_tasks


def print_summary(results: list[dict]):
    """Print test results summary."""
    passed = sum(1 for r in results if r["success"])
    failed = len(results) - passed
    total_duration = sum(r.get("duration_seconds", 0) for r in results)

    print("\n" + "=" * 60)
    print("TEST RESULTS SUMMARY")
    print("=" * 60)
    print(f"Total:    {len(results)}")
    print(f"Passed:   {passed}")
    print(f"Failed:   {failed}")
    print(f"Duration: {total_duration:.1f}s")
    print(f"Pass Rate: {(passed/len(results)*100):.1f}%" if results else "N/A")
    print("=" * 60)

    if failed > 0:
        print("\nFailed Tests:")
        for r in results:
            if not r["success"]:
                print(f"  [X] {r['task'][:70]}...")
                for err in r.get("errors", [])[:2]:
                    print(f"    Error: {err[:80]}")
    print()


async def main():
    args = parse_args()

    # Check for API key
    if not os.getenv("GEMINI_API_KEY"):
        print("Error: GEMINI_API_KEY environment variable is required")
        print("Set it in your .env file or export it:")
        print("  export GEMINI_API_KEY=your-api-key")
        sys.exit(1)

    # Determine headless mode
    headless = not args.headed
    if os.getenv("CI") == "true":
        headless = True  # Always headless in CI

    tests_dir = Path(__file__).parent.parent / "generated" / "e2e"

    # Handle single task mode
    if args.task:
        print(f"Running single test task: {args.task}")
        agent = BrowserTestAgent(headless=headless)
        result = await agent.run_test(args.task, args.url)
        await agent._close_browser()

        status = "PASSED" if result["success"] else "FAILED"
        print(f"\nResult: {status}")
        print(f"Steps: {result['steps']}")
        print(f"Duration: {result['duration_seconds']:.1f}s")

        if result["errors"]:
            print("Errors:")
            for err in result["errors"]:
                print(f"  - {err}")

        sys.exit(0 if result["success"] else 1)

    # Load test tasks from files
    test_tasks = load_test_files(tests_dir, args.file)

    if not test_tasks:
        print("No E2E test tasks found.")
        print(f"Looking in: {tests_dir}")
        print("\nTo generate tests, run:")
        print("  npm run test:generate -- generate src/components/YourComponent.jsx --save")
        sys.exit(0)

    print(f"\n{'=' * 60}")
    print(f"BROWSER-USE E2E TEST RUNNER")
    print(f"{'=' * 60}")
    print(f"Tests to run: {len(test_tasks)}")
    print(f"Headless: {headless}")
    print(f"Base URL: {args.url}")
    print(f"{'=' * 60}")

    # Run tests
    agent = BrowserTestAgent(headless=headless)

    try:
        results = await agent.run_test_suite(
            test_tasks,
            stop_on_failure=args.stop_on_failure
        )
    finally:
        await agent._close_browser()

    # Print summary
    print_summary(results)

    # Save report if requested
    if args.report:
        agent.save_report(results, args.report)
    else:
        # Default report location
        report_dir = Path(__file__).parent.parent / "reports"
        report_dir.mkdir(exist_ok=True)
        report_file = report_dir / f"e2e-report-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
        agent.save_report(results, str(report_file))

    # Exit with appropriate code
    failed = sum(1 for r in results if not r["success"])
    sys.exit(1 if failed > 0 else 0)


if __name__ == "__main__":
    asyncio.run(main())
