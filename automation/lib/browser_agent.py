"""
Browser-Use Agent Wrapper for E2E Testing
Uses Gemini 2.5 Flash + browser-use for AI-driven browser automation
"""

import asyncio
import os
import json
from datetime import datetime
from pathlib import Path
from typing import Optional
from dotenv import load_dotenv

# Load environment variables
load_dotenv(Path(__file__).parent.parent.parent / ".env")

from langchain_google_genai import ChatGoogleGenerativeAI
from browser_use import Agent, Browser
from browser_use.browser.browser import BrowserConfig


class BrowserTestAgent:
    """
    AI-powered browser test agent using Gemini and browser-use.
    Executes natural language test tasks autonomously.
    """

    def __init__(self, headless: bool = True, recording_dir: Optional[str] = None):
        """
        Initialize the browser test agent.

        Args:
            headless: Run browser in headless mode (default: True)
            recording_dir: Directory to save session recordings
        """
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise ValueError("GEMINI_API_KEY environment variable is required")

        self.llm = ChatGoogleGenerativeAI(
            model="gemini-2.5-flash",
            google_api_key=api_key,
            temperature=0.1,  # Low temperature for consistent test execution
        )

        self.headless = headless
        self.recording_dir = recording_dir
        self.browser = None
        self.results = []

    async def _init_browser(self):
        """Initialize browser instance if not already done."""
        if self.browser is None:
            config = BrowserConfig(headless=self.headless)
            self.browser = Browser(config=config)

    async def _close_browser(self):
        """Close browser instance."""
        if self.browser:
            await self.browser.close()
            self.browser = None

    async def run_test(
        self,
        task: str,
        start_url: str = "http://localhost:5173",
        max_steps: int = 25,
        timeout: int = 120
    ) -> dict:
        """
        Run a single E2E test task.

        Args:
            task: Natural language description of the test task
            start_url: URL to start the test from
            max_steps: Maximum number of actions the agent can take
            timeout: Timeout in seconds

        Returns:
            dict with test results including success status and details
        """
        await self._init_browser()

        start_time = datetime.now()
        result = {
            "task": task,
            "url": start_url,
            "success": False,
            "steps": 0,
            "duration_seconds": 0,
            "errors": [],
            "actions": [],
        }

        try:
            # Include the start URL in the task if not already present
            full_task = task
            if start_url and start_url not in task:
                full_task = f"First navigate to {start_url}. Then: {task}"

            # Create agent for this test
            agent = Agent(
                task=full_task,
                llm=self.llm,
                browser=self.browser,
            )

            # Run the agent
            history = await asyncio.wait_for(
                agent.run(max_steps=max_steps),
                timeout=timeout
            )

            # Extract results from history
            # AgentHistoryList has .history attribute with list of AgentHistory items
            if hasattr(history, 'history'):
                result["steps"] = len(history.history)
                # Extract actions from history
                result["actions"] = []
                for h in history.history[:10]:
                    if hasattr(h, 'model_output') and h.model_output:
                        result["actions"].append(str(h.model_output))

            # Check if task was done successfully
            # Look at the last history item for done status
            result["success"] = True
            if hasattr(history, 'history') and history.history:
                last_item = history.history[-1]
                if hasattr(last_item, 'result') and last_item.result:
                    for r in last_item.result:
                        if hasattr(r, 'error') and r.error:
                            result["errors"].append(str(r.error))
                            result["success"] = False
                        # Check extracted content for failure messages
                        if hasattr(r, 'extracted_content') and r.extracted_content:
                            content = str(r.extracted_content).lower()
                            if 'failed' in content or 'error' in content or 'refused' in content:
                                if r.extracted_content not in result["errors"]:
                                    result["errors"].append(str(r.extracted_content))
                                result["success"] = False

        except asyncio.TimeoutError:
            result["errors"].append(f"Test timed out after {timeout} seconds")
        except Exception as e:
            result["errors"].append(str(e))

        result["duration_seconds"] = (datetime.now() - start_time).total_seconds()
        return result

    async def run_test_suite(
        self,
        tests: list[dict],
        stop_on_failure: bool = False
    ) -> list[dict]:
        """
        Run multiple test tasks sequentially.

        Args:
            tests: List of test definitions with 'task' and optional 'url' keys
            stop_on_failure: Stop execution if a test fails

        Returns:
            List of test results
        """
        results = []

        for i, test in enumerate(tests):
            print(f"\n[{i+1}/{len(tests)}] Running: {test['task'][:60]}...")

            result = await self.run_test(
                task=test["task"],
                start_url=test.get("url", "http://localhost:5173"),
                max_steps=test.get("max_steps", 25),
                timeout=test.get("timeout", 120)
            )

            results.append(result)

            status = "PASSED" if result["success"] else "FAILED"
            print(f"   {status} ({result['duration_seconds']:.1f}s, {result['steps']} steps)")

            if result["errors"]:
                for error in result["errors"][:3]:
                    print(f"   Error: {error[:100]}")

            if stop_on_failure and not result["success"]:
                print("\nStopping test suite due to failure.")
                break

        await self._close_browser()
        return results

    def generate_report(self, results: list[dict]) -> dict:
        """
        Generate a summary report from test results.

        Args:
            results: List of test results

        Returns:
            Summary report dictionary
        """
        passed = sum(1 for r in results if r["success"])
        failed = len(results) - passed
        total_duration = sum(r["duration_seconds"] for r in results)

        return {
            "summary": {
                "total": len(results),
                "passed": passed,
                "failed": failed,
                "pass_rate": f"{(passed/len(results)*100):.1f}%" if results else "0%",
                "total_duration_seconds": total_duration,
            },
            "tests": results,
            "timestamp": datetime.now().isoformat(),
        }

    def save_report(self, results: list[dict], output_path: str):
        """Save test report to JSON file."""
        report = self.generate_report(results)

        output_file = Path(output_path)
        output_file.parent.mkdir(parents=True, exist_ok=True)

        with open(output_file, 'w') as f:
            json.dump(report, f, indent=2)

        print(f"\nReport saved to: {output_path}")


async def run_single_test(task: str, url: str = "http://localhost:5173", headless: bool = True):
    """
    Convenience function to run a single test.

    Example:
        asyncio.run(run_single_test(
            "Click the login button and verify the login form appears",
            "http://localhost:5173"
        ))
    """
    agent = BrowserTestAgent(headless=headless)
    result = await agent.run_test(task, url)
    await agent._close_browser()
    return result


if __name__ == "__main__":
    # Quick test
    import sys

    if len(sys.argv) > 1:
        task = " ".join(sys.argv[1:])
    else:
        task = "Go to the page and verify it loads correctly"

    print(f"Running test: {task}")
    result = asyncio.run(run_single_test(task, headless=False))

    print(f"\nResult: {'PASSED' if result['success'] else 'FAILED'}")
    print(f"Steps: {result['steps']}")
    print(f"Duration: {result['duration_seconds']:.1f}s")

    if result["errors"]:
        print("Errors:")
        for error in result["errors"]:
            print(f"  - {error}")
