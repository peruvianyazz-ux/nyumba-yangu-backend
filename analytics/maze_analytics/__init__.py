"""External probabilistic analytics and forecasting package for Maze POS & ERP."""

from .baseline import BASELINE_MODELS, select_best_baseline
from .calendar_features import correct_stockout_demand, extract_kenyan_calendar_features
from .client import MazeAnalyticsClient
from .heavy_models import forecast_gbdt, forecast_prophet_style, forecast_sarima
from .models import ForecastModelConfig, run_forecasting_pipeline

__all__ = [
    "BASELINE_MODELS",
    "ForecastModelConfig",
    "MazeAnalyticsClient",
    "correct_stockout_demand",
    "extract_kenyan_calendar_features",
    "forecast_gbdt",
    "forecast_prophet_style",
    "forecast_sarima",
    "run_forecasting_pipeline",
    "select_best_baseline",
]
