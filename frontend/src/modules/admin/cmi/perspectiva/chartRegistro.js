import {
  Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, LineController,
  BarElement, ArcElement, Title, Tooltip, Legend, Filler,
} from 'chart.js';

// Idempotente: el gráfico mixto (barras + línea de % acumulado) necesita LineController.
ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, LineController, BarElement, ArcElement, Title, Tooltip, Legend, Filler);
