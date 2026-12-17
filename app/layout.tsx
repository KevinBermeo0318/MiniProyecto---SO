import "./globals.css";

export const metadata = {
  title: "Laboratorio de Estrés",
  description: "Dashboard de saturación HTTP, PostgreSQL e infraestructura Docker"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
