import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.util.Random;
import java.util.stream.IntStream;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;

/**
 * The smoke run's photos ({@code java Photos.java <dir> <count>}): JPEGs of a phone camera's size
 * with its noise, so they weigh and decode like photos, each with its own colours and circle.
 */
class Photos {
    static final int WIDTH = 2400;
    static final int HEIGHT = 1800;

    public static void main(String[] args) {
        System.setProperty("java.awt.headless", "true");
        ImageIO.setUseCache(false);
        IntStream.rangeClosed(1, Integer.parseInt(args[1])).parallel().forEach(n -> write(new File(args[0], String.format("photo-%02d.jpg", n)), n));
    }

    static void write(File file, int n) {
        var image = new BufferedImage(WIDTH, HEIGHT, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        for (int i = 0; i < 12; i++) {
            g.setColor(Color.getHSBColor((i + n) / 12f, 0.7f, 0.8f));
            g.fillRect(i * WIDTH / 12, 0, WIDTH / 12, HEIGHT);
        }
        g.setColor(Color.WHITE);
        g.fillOval(n * 60, 300, 1000, 1000);
        g.dispose();
        var random = new Random(n);
        int[] row = new int[WIDTH];
        for (int y = 0; y < HEIGHT; y++) {
            image.getRGB(0, y, WIDTH, 1, row, 0, WIDTH);
            for (int x = 0; x < WIDTH; x++) {
                int noise = random.nextInt(65) - 32;
                row[x] = channel(row[x] >> 16, noise) << 16 | channel(row[x] >> 8, noise) << 8 | channel(row[x], noise);
            }
            image.setRGB(0, y, WIDTH, 1, row, 0, WIDTH);
        }
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var out = ImageIO.createImageOutputStream(file)) {
            var quality = writer.getDefaultWriteParam();
            quality.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            quality.setCompressionQuality(0.9f);
            writer.setOutput(out);
            writer.write(null, new IIOImage(image, null, null), quality);
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        } finally {
            writer.dispose();
        }
    }

    static int channel(int value, int noise) {
        return Math.max(0, Math.min(255, (value & 255) + noise));
    }
}
