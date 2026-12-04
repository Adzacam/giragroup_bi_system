// V1.1-D4: registro idempotente de lo que la dispersión necesita además de chartRegistro.
import {
  Chart as ChartJS, ScatterController, PointElement, LineElement, LinearScale, Tooltip, Legend,
} from 'chart.js';

ChartJS.register(ScatterController, PointElement, LineElement, LinearScale, Tooltip, Legend);
