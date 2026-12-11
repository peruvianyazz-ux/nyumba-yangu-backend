"""External probabilistic analytics and forecasting package for Maze POS & ERP."""

from .client import MazeAnalyticsClient
from .models import (
    ForecastModelConfig,
    run_forecasting_pipeline,
)

__all__ = [
    "ForecastModelConfig",
    "MazeAnalyticsClient",
    "run_forecasting_pipeline",
]
